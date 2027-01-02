-- Accountant workflow notifications:
--   1. accountant_unpaid_bills_digest : 1-per-batch/term summary to active Accountants when promotions/transfers/enrollments create unpaid student_fees rows
--   2. overdue_fees_digest            : Weekly digest of overdue unpaid/partial balances (term ended or billed 30+ days ago) reminding Accountants to send fee reminders
--   3. missing_fee_structure          : Alert when an active term/class has enrolled students without an active fee_structures configuration
--   4. payment_audit_alert            : Audit alert to active Accountants when an admin/system actor edits or deletes a recorded payment_transactions row

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Shared deduplication store across scheduled workflow jobs and trigger guards.
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_accountant_notification(p_dedup_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF p_dedup_key IS NULL OR pg_catalog.btrim(p_dedup_key) = '' THEN
    RETURN false;
  END IF;

  INSERT INTO private.notification_dispatch_log (dedup_key)
  VALUES (p_dedup_key)
  ON CONFLICT (dedup_key) DO NOTHING;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION private.claim_accountant_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for Accountant workflow triggers and scheduled scans.
CREATE INDEX IF NOT EXISTS profiles_school_role_status_idx
  ON public.profiles (school_id, role, status);

CREATE INDEX IF NOT EXISTS student_fees_school_status_term_idx
  ON public.student_fees (school_id, status, term_id, student_id);

CREATE INDEX IF NOT EXISTS fee_structures_school_scope_status_idx
  ON public.fee_structures (school_id, academic_year_id, term_id, class_id, status);

CREATE INDEX IF NOT EXISTS student_enrollments_school_scope_class_idx
  ON public.student_enrollments (school_id, academic_year_id, term_id, class_id, student_id);

-- Helper to format numeric currency amounts safely without inventing currency codes.
CREATE OR REPLACE FUNCTION private.format_accountant_money(
  p_amount numeric,
  p_currency_code text DEFAULT NULL
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(p_currency_code, ''))), '') IS NOT NULL
      THEN pg_catalog.upper(pg_catalog.btrim(p_currency_code)) || ' ' || pg_catalog.to_char(coalesce(p_amount, 0::numeric), 'FM999,999,990.00'::text)
    ELSE pg_catalog.to_char(coalesce(p_amount, 0::numeric), 'FM999,999,990.00'::text)
  END;
$function$;

REVOKE ALL ON FUNCTION private.format_accountant_money(numeric, text)
  FROM PUBLIC, anon, authenticated;

-- Shared active-accountant notifier with optional per-user deduplication key.
CREATE OR REPLACE FUNCTION private.notify_active_school_accountants(
  p_school_id uuid,
  p_title text,
  p_message text,
  p_type text,
  p_exclude_user_id uuid DEFAULT NULL,
  p_dedup_prefix text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_accountant record;
  v_inserted integer := 0;
  v_dedup_key text;
BEGIN
  IF p_school_id IS NULL THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.schools AS school
    WHERE school.id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
  ) THEN
    RETURN 0;
  END IF;

  FOR v_accountant IN
    SELECT acct.id
    FROM public.profiles AS acct
    WHERE acct.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(acct.role, ''))) = 'accountant'
      AND lower(pg_catalog.btrim(coalesce(acct.status, ''))) = 'active'
      AND coalesce(acct.is_archived, false) = false
      AND (p_exclude_user_id IS NULL OR acct.id IS DISTINCT FROM p_exclude_user_id)
  LOOP
    IF p_dedup_prefix IS NOT NULL AND pg_catalog.btrim(p_dedup_prefix) <> '' THEN
      v_dedup_key := p_dedup_prefix || ':' || v_accountant.id::text;
      IF NOT private.claim_accountant_notification(v_dedup_key) THEN
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      p_school_id,
      v_accountant.id,
      p_title,
      pg_catalog.left(p_message, 240),
      p_type,
      false
    );
    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_active_school_accountants(uuid, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. New Unpaid Term Bills Generated (`accountant_unpaid_bills_digest`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_accountant_unpaid_bills_digest()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_group record;
  v_currency_summary text;
  v_class_summary text;
  v_term_name text;
  v_year_label text;
  v_single_student_name text;
  v_is_transfer boolean;
  v_scope_label text;
  v_message text;
BEGIN
  FOR v_group IN
    SELECT
      r.school_id,
      r.academic_year_id,
      r.term_id,
      count(*) AS bill_count,
      count(DISTINCT r.student_id) AS student_count,
      min(r.student_id::text)::uuid AS sample_student_id
    FROM inserted_rows AS r
    WHERE r.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(r.status::text, ''))) = 'unpaid'
      AND coalesce(r.total_paid, 0) = 0
      AND coalesce(r.total_fees, 0) > 0
    GROUP BY r.school_id, r.academic_year_id, r.term_id
  LOOP
    SELECT
      pg_catalog.string_agg(
        private.format_accountant_money(cur.total_amt, cur.currency_code),
        ' / '::text ORDER BY cur.currency_code
      )
    INTO v_currency_summary
    FROM (
      SELECT
        coalesce(
          nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(r.currency_code, ''))), ''),
          nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(fs.currency_code, ''))), ''),
          ''
        ) AS currency_code,
        sum(coalesce(r.total_fees, 0)) AS total_amt
      FROM inserted_rows AS r
      LEFT JOIN public.fee_structures AS fs
        ON fs.id = r.fee_structure_id
      WHERE r.school_id = v_group.school_id
        AND r.academic_year_id IS NOT DISTINCT FROM v_group.academic_year_id
        AND r.term_id IS NOT DISTINCT FROM v_group.term_id
        AND lower(pg_catalog.btrim(coalesce(r.status::text, ''))) = 'unpaid'
        AND coalesce(r.total_paid, 0) = 0
        AND coalesce(r.total_fees, 0) > 0
      GROUP BY 1
    ) AS cur;

    WITH distinct_classes AS (
      SELECT DISTINCT coalesce(nullif(pg_catalog.btrim(c.name), ''), 'Class') AS class_name
      FROM inserted_rows AS r
      LEFT JOIN public.classes AS c
        ON c.id = r.class_id
      WHERE r.school_id = v_group.school_id
        AND r.academic_year_id IS NOT DISTINCT FROM v_group.academic_year_id
        AND r.term_id IS NOT DISTINCT FROM v_group.term_id
        AND lower(pg_catalog.btrim(coalesce(r.status::text, ''))) = 'unpaid'
        AND coalesce(r.total_paid, 0) = 0
        AND coalesce(r.total_fees, 0) > 0
    ),
    numbered AS (
      SELECT class_name, row_number() OVER (ORDER BY class_name) AS rn, count(*) OVER () AS total_classes
      FROM distinct_classes
    )
    SELECT
      pg_catalog.string_agg(class_name, ', '::text ORDER BY rn)
        || CASE
             WHEN max(total_classes) > 2 THEN ' (+' || (max(total_classes) - 2)::text || ' more)'
             ELSE ''
           END
    INTO v_class_summary
    FROM numbered
    WHERE rn <= 2;

    SELECT nullif(pg_catalog.btrim(t.name), '')
    INTO v_term_name
    FROM public.terms AS t
    WHERE t.id = v_group.term_id;

    SELECT nullif(pg_catalog.btrim(ay.year_label), '')
    INTO v_year_label
    FROM public.academic_years AS ay
    WHERE ay.id = v_group.academic_year_id;

    v_scope_label := trim(both ' ' FROM
      coalesce(v_term_name, 'Current term')
      || CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    );

    SELECT EXISTS (
      SELECT 1
      FROM inserted_rows AS r
      JOIN public.student_transfers AS st
        ON st.source_student_id = r.student_id
      WHERE r.school_id = v_group.school_id
        AND r.academic_year_id IS NOT DISTINCT FROM v_group.academic_year_id
        AND r.term_id IS NOT DISTINCT FROM v_group.term_id
        AND (
          lower(pg_catalog.btrim(coalesce(st.status::text, ''))) = 'code_issued'
          OR (
            st.target_school_id = v_group.school_id
            AND lower(pg_catalog.btrim(coalesce(st.status::text, ''))) = 'completed'
            AND st.completed_at >= now() - interval '5 minutes'
          )
        )
    )
    INTO v_is_transfer;

    IF v_group.student_count = 1 THEN
      SELECT nullif(pg_catalog.btrim(p.full_name), '')
      INTO v_single_student_name
      FROM public.profiles AS p
      WHERE p.id = v_group.sample_student_id;

      v_message := v_group.bill_count::text
        || ' new unpaid term bill (' || coalesce(v_currency_summary, '0.00') || ') was generated for '
        || CASE WHEN v_is_transfer THEN 'transferred student ' ELSE '' END
        || coalesce(v_single_student_name, 'student')
        || CASE WHEN v_class_summary IS NOT NULL THEN ' in ' || v_class_summary ELSE '' END
        || ' for ' || v_scope_label || '.';
    ELSE
      v_message := v_group.bill_count::text
        || ' new unpaid term bills (' || coalesce(v_currency_summary, '0.00') || ') were generated for '
        || v_group.student_count::text || ' students in ' || v_scope_label
        || CASE WHEN v_class_summary IS NOT NULL THEN ' across ' || v_class_summary ELSE '' END
        || '.';
    END IF;

    PERFORM private.notify_active_school_accountants(
      v_group.school_id,
      'New Unpaid Term Bills Generated',
      v_message,
      'accountant_unpaid_bills_digest',
      NULL,
      NULL
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_accountant_unpaid_bills_digest()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_fees_notify_accountant_bills_stmt ON public.student_fees;
CREATE TRIGGER student_fees_notify_accountant_bills_stmt
  AFTER INSERT ON public.student_fees
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_accountant_unpaid_bills_digest();

-- ============================================================================
-- 2 & 3 Helper: Missing Fee Structure Alert (`missing_fee_structure`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.emit_missing_fee_structure_alerts(
  p_school_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
  v_inserted integer := 0;
  v_message text;
  v_dedup_prefix text;
  v_week_bucket text := pg_catalog.to_char(CURRENT_DATE::timestamptz, 'IYYY-"W"IW'::text);
BEGIN
  FOR v_row IN
    WITH missing_classes AS (
      SELECT
        s.id AS school_id,
        ay.id AS academic_year_id,
        ay.year_label,
        t.id AS term_id,
        t.name AS term_name,
        c.id AS class_id,
        coalesce(nullif(pg_catalog.btrim(c.name), ''), 'Unnamed Class') AS class_name,
        count(DISTINCT se.student_id) AS enrolled_students
      FROM public.schools AS s
      JOIN public.academic_years AS ay
        ON ay.school_id = s.id
       AND lower(pg_catalog.btrim(coalesce(ay.status::text, ''))) = 'active'
      JOIN public.terms AS t
        ON t.school_id = s.id
       AND t.academic_year_id = ay.id
       AND lower(pg_catalog.btrim(coalesce(t.status::text, ''))) = 'active'
       AND coalesce(t.is_archived, false) = false
      JOIN public.classes AS c
        ON c.school_id = s.id
       AND lower(pg_catalog.btrim(coalesce(c.status::text, ''))) = 'active'
       AND coalesce(c.is_archived, false) = false
      JOIN public.student_enrollments AS se
        ON se.school_id = s.id
       AND se.academic_year_id = ay.id
       AND se.term_id = t.id
       AND se.class_id = c.id
       AND lower(pg_catalog.btrim(coalesce(se.enrollment_status::text, 'normal')))
           NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
      WHERE lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
        AND (p_school_id IS NULL OR s.id = p_school_id)
        AND NOT EXISTS (
          SELECT 1
          FROM public.fee_structures AS fs
          WHERE fs.school_id = s.id
            AND fs.academic_year_id = ay.id
            AND fs.term_id = t.id
            AND fs.class_id = c.id
            AND lower(pg_catalog.btrim(coalesce(fs.status::text, ''))) = 'active'
        )
      GROUP BY s.id, ay.id, ay.year_label, t.id, t.name, c.id, c.name
    ),
    numbered AS (
      SELECT
        mc.*,
        row_number() OVER (PARTITION BY mc.school_id, mc.academic_year_id, mc.term_id ORDER BY mc.class_name, mc.class_id) AS rn,
        count(*) OVER (PARTITION BY mc.school_id, mc.academic_year_id, mc.term_id) AS missing_count,
        sum(mc.enrolled_students) OVER (PARTITION BY mc.school_id, mc.academic_year_id, mc.term_id) AS total_enrolled
      FROM missing_classes AS mc
    )
    SELECT
      n.school_id,
      n.academic_year_id,
      max(n.year_label) AS year_label,
      n.term_id,
      max(n.term_name) AS term_name,
      max(n.missing_count)::bigint AS missing_count,
      max(n.total_enrolled)::bigint AS total_enrolled,
      pg_catalog.string_agg(n.class_id::text, ','::text ORDER BY n.class_id::text) AS class_sig,
      pg_catalog.string_agg(
        CASE WHEN n.rn <= 3 THEN n.class_name END,
        ', '::text ORDER BY n.rn
      ) || CASE
             WHEN max(n.missing_count) > 3 THEN ' (+' || (max(n.missing_count) - 3)::text || ' more)'
             ELSE ''
           END AS class_summary
    FROM numbered AS n
    GROUP BY n.school_id, n.academic_year_id, n.term_id
  LOOP
    v_dedup_prefix :=
      'acct_missing_fee_struct:' || v_row.school_id::text
      || ':' || v_row.term_id::text
      || ':' || pg_catalog.md5(v_row.class_sig)
      || ':' || v_week_bucket;

    v_message :=
      coalesce(nullif(pg_catalog.btrim(v_row.term_name), ''), 'Active term')
      || CASE
           WHEN nullif(pg_catalog.btrim(v_row.year_label), '') IS NOT NULL
             THEN ' (' || pg_catalog.btrim(v_row.year_label) || ')'
           ELSE ''
         END
      || ' has ' || v_row.total_enrolled::text || ' enrolled student'
      || CASE WHEN v_row.total_enrolled = 1 THEN '' ELSE 's' END
      || ' across ' || v_row.missing_count::text || ' class'
      || CASE WHEN v_row.missing_count = 1 THEN '' ELSE 'es' END
      || ' with no active fee structure: ' || v_row.class_summary || '.';

    v_inserted := v_inserted + private.notify_active_school_accountants(
      v_row.school_id,
      'Missing Fee Structure Alert',
      v_message,
      'missing_fee_structure',
      NULL,
      v_dedup_prefix
    );
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.emit_missing_fee_structure_alerts(uuid)
  FROM PUBLIC, anon, authenticated;

-- Trigger functions for real-time Missing Fee Structure detection when classes are enrolled or structures deactivated/deleted.
CREATE OR REPLACE FUNCTION private.trg_enrollments_check_missing_fee_structure()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_school record;
BEGIN
  FOR v_school IN
    SELECT DISTINCT r.school_id
    FROM new_rows AS r
    WHERE r.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(r.enrollment_status::text, 'normal')))
          NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
  LOOP
    PERFORM private.emit_missing_fee_structure_alerts(v_school.school_id);
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.trg_enrollments_check_missing_fee_structure()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_enrollments_check_missing_fee_structure_stmt ON public.student_enrollments;
CREATE TRIGGER student_enrollments_check_missing_fee_structure_stmt
  AFTER INSERT ON public.student_enrollments
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.trg_enrollments_check_missing_fee_structure();

CREATE OR REPLACE FUNCTION private.trg_fee_structures_update_check_missing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_school record;
BEGIN
  FOR v_school IN
    SELECT DISTINCT s.school_id
    FROM (
      SELECT o.school_id
      FROM old_rows AS o
      JOIN new_rows AS n ON n.id = o.id
      WHERE o.school_id IS NOT NULL
        AND (
          lower(pg_catalog.btrim(coalesce(o.status::text, ''))) IS DISTINCT FROM lower(pg_catalog.btrim(coalesce(n.status::text, '')))
          OR o.class_id IS DISTINCT FROM n.class_id
          OR o.academic_year_id IS DISTINCT FROM n.academic_year_id
          OR o.term_id IS DISTINCT FROM n.term_id
        )
    ) AS s
  LOOP
    PERFORM private.emit_missing_fee_structure_alerts(v_school.school_id);
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.trg_fee_structures_update_check_missing()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fee_structures_check_missing_update_stmt ON public.fee_structures;
CREATE TRIGGER fee_structures_check_missing_update_stmt
  AFTER UPDATE ON public.fee_structures
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.trg_fee_structures_update_check_missing();

CREATE OR REPLACE FUNCTION private.trg_fee_structures_delete_check_missing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_school record;
BEGIN
  FOR v_school IN
    SELECT DISTINCT o.school_id
    FROM old_rows AS o
    WHERE o.school_id IS NOT NULL
  LOOP
    PERFORM private.emit_missing_fee_structure_alerts(v_school.school_id);
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.trg_fee_structures_delete_check_missing()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fee_structures_check_missing_delete_stmt ON public.fee_structures;
CREATE TRIGGER fee_structures_check_missing_delete_stmt
  AFTER DELETE ON public.fee_structures
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.trg_fee_structures_delete_check_missing();

-- ============================================================================
-- 4. Fee Adjustment / Deletion Audit Alert (`payment_audit_alert`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_accountant_payment_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_actor_role text;
  v_actor_name text;
  v_actor_label text;
  v_school_id uuid;
  v_student_id uuid;
  v_student_fee_id uuid;
  v_student_name text;
  v_currency_code text;
  v_old_amount_label text;
  v_new_amount_label text;
  v_title text;
  v_message text;
  v_change_detail text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.amount IS NOT DISTINCT FROM OLD.amount
       AND NEW.payment_method IS NOT DISTINCT FROM OLD.payment_method
       AND NEW.reference_number IS NOT DISTINCT FROM OLD.reference_number
       AND NEW.notes IS NOT DISTINCT FROM OLD.notes
       AND NEW.student_fee_id IS NOT DISTINCT FROM OLD.student_fee_id
       AND NEW.student_id IS NOT DISTINCT FROM OLD.student_id
       AND NEW.payment_date IS NOT DISTINCT FROM OLD.payment_date
       AND NEW.is_historical IS NOT DISTINCT FROM OLD.is_historical THEN
      RETURN NEW;
    END IF;
  END IF;

  IF v_actor_id IS NOT NULL THEN
    SELECT
      lower(pg_catalog.btrim(coalesce(p.role, ''))),
      nullif(pg_catalog.btrim(p.full_name), '')
    INTO v_actor_role, v_actor_name
    FROM public.profiles AS p
    WHERE p.id = v_actor_id;

    -- Alert on non-accountant (e.g., Admin / system) overrides/voids only.
    IF v_actor_role = 'accountant' THEN
      RETURN COALESCE(NEW, OLD);
    END IF;
  END IF;

  v_school_id := COALESCE(NEW.school_id, OLD.school_id);
  IF v_school_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_student_id := COALESCE(NEW.student_id, OLD.student_id);
  v_student_fee_id := COALESCE(NEW.student_fee_id, OLD.student_fee_id);

  IF v_actor_id IS NULL THEN
    v_actor_label := 'A system administrator';
  ELSIF v_actor_role IN ('admin', 'super_admin') THEN
    v_actor_label := coalesce('Admin ' || v_actor_name, 'An administrator');
  ELSE
    v_actor_label := coalesce(v_actor_name, pg_catalog.initcap(coalesce(v_actor_role, 'staff')));
  END IF;

  SELECT nullif(pg_catalog.btrim(p.full_name), '')
  INTO v_student_name
  FROM public.profiles AS p
  WHERE p.id = v_student_id;

  SELECT
    coalesce(
      nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(sf.currency_code, ''))), ''),
      nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(fs.currency_code, ''))), ''),
      ''
    )
  INTO v_currency_code
  FROM public.student_fees AS sf
  LEFT JOIN public.fee_structures AS fs
    ON fs.id = sf.fee_structure_id
  WHERE sf.id = v_student_fee_id;

  v_old_amount_label := private.format_accountant_money(OLD.amount, v_currency_code);

  IF TG_OP = 'DELETE' THEN
    v_title := 'Payment Transaction Voided';
    v_message := v_actor_label
      || ' deleted a recorded payment of ' || v_old_amount_label
      || ' for ' || coalesce(v_student_name, 'student')
      || CASE
           WHEN nullif(pg_catalog.btrim(OLD.payment_method), '') IS NOT NULL
             THEN ' (' || pg_catalog.btrim(OLD.payment_method) || ')'
           ELSE ''
         END
      || CASE
           WHEN nullif(pg_catalog.btrim(OLD.reference_number), '') IS NOT NULL
             THEN ' [Ref: ' || pg_catalog.btrim(OLD.reference_number) || ']'
           ELSE ''
         END
      || '.';
  ELSE
    v_title := 'Payment Transaction Adjusted';
    IF NEW.amount IS DISTINCT FROM OLD.amount THEN
      v_new_amount_label := private.format_accountant_money(NEW.amount, v_currency_code);
      v_change_detail := 'amount changed from ' || v_old_amount_label || ' to ' || v_new_amount_label;
    ELSIF NEW.payment_method IS DISTINCT FROM OLD.payment_method THEN
      v_change_detail := 'payment method changed from '
        || coalesce(nullif(pg_catalog.btrim(OLD.payment_method), ''), 'unspecified')
        || ' to '
        || coalesce(nullif(pg_catalog.btrim(NEW.payment_method), ''), 'unspecified');
    ELSIF NEW.reference_number IS DISTINCT FROM OLD.reference_number THEN
      v_change_detail := 'reference updated on ' || v_old_amount_label || ' payment';
    ELSE
      v_change_detail := 'payment details modified (' || v_old_amount_label || ')';
    END IF;

    v_message := v_actor_label
      || ' modified a payment for ' || coalesce(v_student_name, 'student')
      || ': ' || v_change_detail || '.';
  END IF;

  PERFORM private.notify_active_school_accountants(
    v_school_id,
    v_title,
    v_message,
    'payment_audit_alert',
    v_actor_id,
    NULL
  );

  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_accountant_payment_audit()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_transactions_notify_accountant_audit ON public.payment_transactions;
CREATE TRIGGER payment_transactions_notify_accountant_audit
  AFTER UPDATE OR DELETE ON public.payment_transactions
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_accountant_payment_audit();

-- ============================================================================
-- Scheduled processor for:
--   - Overdue Fees Weekly Digest (`overdue_fees_digest`)
--   - Missing Fee Structure Alert (`missing_fee_structure`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_accountant_workflow_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_total_inserted integer := 0;
  v_week_bucket text := pg_catalog.to_char(CURRENT_DATE::timestamptz, 'IYYY-"W"IW'::text);
  v_overdue record;
  v_dedup_prefix text;
  v_message text;
BEGIN
  -- A. Overdue Fees Digest (`overdue_fees_digest`)
  -- Flags students with Unpaid/Partial balances where the fee term has ended
  -- OR the unpaid/partial fee record is at least 30 days old.
  FOR v_overdue IN
    WITH overdue_rows AS (
      SELECT
        sf.school_id,
        sf.student_id,
        sf.id AS fee_id,
        coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0)) AS owed_balance,
        coalesce(
          nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(sf.currency_code, ''))), ''),
          nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(fs.currency_code, ''))), ''),
          ''
        ) AS currency_code
      FROM public.student_fees AS sf
      JOIN public.schools AS s
        ON s.id = sf.school_id
       AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
      LEFT JOIN public.profiles AS stu_prof
        ON stu_prof.id = sf.student_id
      LEFT JOIN public.terms AS t
        ON t.id = sf.term_id
      LEFT JOIN public.fee_structures AS fs
        ON fs.id = sf.fee_structure_id
      WHERE lower(pg_catalog.btrim(coalesce(sf.status::text, ''))) IN ('unpaid', 'partial')
        AND coalesce(stu_prof.is_archived, false) = false
        AND coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0)) > 0
        AND (
          (NULLIF(t.end_date::text, '') IS NOT NULL AND NULLIF(t.end_date::text, '')::date < CURRENT_DATE)
          OR sf.created_at <= now() - interval '30 days'
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.student_enrollments AS se
          WHERE se.school_id = sf.school_id
            AND se.student_id = sf.student_id
            AND se.academic_year_id IS NOT DISTINCT FROM sf.academic_year_id
            AND se.term_id IS NOT DISTINCT FROM sf.term_id
            AND lower(pg_catalog.btrim(coalesce(se.enrollment_status::text, '')))
                IN ('transferred', 'withdrawn', 'dropped')
        )
    ),
    currency_totals AS (
      SELECT
        o.school_id,
        o.currency_code,
        sum(o.owed_balance) AS total_owed
      FROM overdue_rows AS o
      GROUP BY o.school_id, o.currency_code
    )
    SELECT
      o.school_id,
      count(DISTINCT o.student_id) AS student_count,
      count(DISTINCT o.fee_id) AS bill_count,
      (
        SELECT pg_catalog.string_agg(
          private.format_accountant_money(ct.total_owed, ct.currency_code),
          ' / '::text ORDER BY ct.currency_code
        )
        FROM currency_totals AS ct
        WHERE ct.school_id = o.school_id
      ) AS balance_summary
    FROM overdue_rows AS o
    GROUP BY o.school_id
  LOOP
    v_dedup_prefix := 'acct_overdue_fees:' || v_overdue.school_id::text || ':' || v_week_bucket;
    v_message :=
      v_overdue.student_count::text
      || CASE
           WHEN v_overdue.student_count = 1 THEN ' student has '
           ELSE ' students have '
         END
      || 'overdue unpaid or partial fee balances ('
      || coalesce(v_overdue.balance_summary, '0.00')
      || ' across ' || v_overdue.bill_count::text || ' bill'
      || CASE WHEN v_overdue.bill_count = 1 THEN '' ELSE 's' END
      || '). Open Finance to send fee reminders.';

    v_total_inserted := v_total_inserted + private.notify_active_school_accountants(
      v_overdue.school_id,
      'Overdue Fees Weekly Digest',
      v_message,
      'overdue_fees_digest',
      NULL,
      v_dedup_prefix
    );
  END LOOP;

  -- B. Missing Fee Structure Alert (`missing_fee_structure`)
  v_total_inserted := v_total_inserted + private.emit_missing_fee_structure_alerts(NULL);

  RETURN v_total_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_accountant_workflow_notifications()
  FROM PUBLIC, anon, authenticated;

-- Schedule execution every 15 minutes via pg_cron when already enabled; managed
-- Postgres restricts creating the scheduler extension inside migration scripts.
DO $cron$
DECLARE
  v_job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    FOR v_job_id IN
      SELECT j.jobid
      FROM cron.job AS j
      WHERE j.jobname = 'notify-accountant-workflow-alerts'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'notify-accountant-workflow-alerts',
      '*/15 * * * *',
      'SELECT private.process_accountant_workflow_notifications();'
    );
  END IF;
END
$cron$;

-- Prevent spoofed client inserts for Accountant workflow notification types.
DROP POLICY IF EXISTS "Only database events create accountant workflow notices"
  ON public.notifications;
CREATE POLICY "Only database events create accountant workflow notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'accountant_unpaid_bills_digest',
      'overdue_fees_digest',
      'missing_fee_structure',
      'payment_audit_alert'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
