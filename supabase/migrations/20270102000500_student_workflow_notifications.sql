-- Student workflow notifications:
--   1. student_library_due_alert : Library Book Due Tomorrow (1 day left), Due Today, & Overdue Reminder
--   2. student_timetable_update  : Class Timetable Changed / Published / Removed or Bell Schedule Updated
--   3. student_fee_due_reminder  : Fee Due-Date Reminder before term deadline, exam clearance, or overdue cycle

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Shared deduplication store across scheduled workflow jobs and trigger guards.
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_student_notification(p_dedup_key text)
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

REVOKE ALL ON FUNCTION private.claim_student_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for student library due, timetable student lookup, and fee reminder scans.
CREATE INDEX IF NOT EXISTS book_borrowings_borrowed_due_date_idx
  ON public.book_borrowings (school_id, status, due_date)
  WHERE status = 'borrowed' AND due_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS student_enrollments_school_class_year_idx
  ON public.student_enrollments (school_id, class_id, academic_year_id, student_id);

CREATE INDEX IF NOT EXISTS timetables_school_class_status_idx
  ON public.timetables (school_id, class_id, status);

CREATE INDEX IF NOT EXISTS student_fees_school_status_term_idx
  ON public.student_fees (school_id, status, term_id, student_id);

-- Helper to format numeric currency amounts safely without inventing currency codes.
CREATE OR REPLACE FUNCTION private.format_student_money(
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

REVOKE ALL ON FUNCTION private.format_student_money(numeric, text)
  FROM PUBLIC, anon, authenticated;

-- Shared class-student timetable notifier (collapses multi-row edits in one transaction to 1 alert/student).
CREATE OR REPLACE FUNCTION private.notify_class_students_timetable_change(
  p_school_id uuid,
  p_class_id uuid,
  p_academic_year_id uuid,
  p_title text,
  p_message text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_student record;
  v_claim_key text;
  v_inserted integer := 0;
BEGIN
  IF p_school_id IS NULL OR p_class_id IS NULL THEN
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

  IF p_academic_year_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.academic_years AS ay
    WHERE ay.id = p_academic_year_id
      AND ay.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(ay.status, ''))) = 'active'
  ) THEN
    RETURN 0;
  END IF;

  FOR v_student IN
    SELECT DISTINCT prof.id AS student_id
    FROM public.students AS st
    JOIN public.profiles AS prof
      ON prof.id = st.id
     AND prof.school_id = p_school_id
    WHERE st.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(prof.role, ''))) = 'student'
      AND lower(pg_catalog.btrim(coalesce(prof.status, ''))) = 'active'
      AND coalesce(prof.is_archived, false) = false
      AND (
        EXISTS (
          SELECT 1
          FROM public.student_enrollments AS se
          WHERE se.school_id = p_school_id
            AND se.student_id = st.id
            AND se.class_id = p_class_id
            AND (p_academic_year_id IS NULL OR se.academic_year_id = p_academic_year_id)
            AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
                NOT IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
        )
        OR (
          st.class_id = p_class_id
          AND (
            p_academic_year_id IS NULL
            OR st.academic_year_id IS NOT DISTINCT FROM p_academic_year_id
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.student_enrollments AS se_bad
            WHERE se_bad.school_id = p_school_id
              AND se_bad.student_id = st.id
              AND (p_academic_year_id IS NULL OR se_bad.academic_year_id = p_academic_year_id)
              AND lower(pg_catalog.btrim(coalesce(se_bad.enrollment_status, '')))
                  IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
          )
        )
      )
  LOOP
    v_claim_key := pg_catalog.format(
      'student_tt:%s:%s:%s:xact:%s',
      p_school_id::text,
      p_class_id::text,
      v_student.student_id::text,
      pg_catalog.pg_current_xact_id()::text
    );

    IF NOT private.claim_student_notification(v_claim_key) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      p_school_id,
      v_student.student_id,
      p_title,
      pg_catalog.left(p_message, 240),
      'student_timetable_update',
      false
    );

    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_class_students_timetable_change(uuid, uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. Class Timetable Changed Triggers (`student_timetable_update`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_students_timetable_lessons_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT DISTINCT
      tt.school_id,
      tt.class_id,
      tt.academic_year_id,
      nullif(pg_catalog.btrim(class_row.name), '') AS class_name,
      nullif(pg_catalog.btrim(year_row.year_label), '') AS year_label
    FROM inserted_rows AS lesson
    JOIN public.timetables AS tt
      ON tt.id = lesson.timetable_id
     AND tt.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = tt.class_id
     AND class_row.school_id = tt.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = tt.academic_year_id
     AND year_row.school_id = tt.school_id
    WHERE tt.class_id IS NOT NULL
  LOOP
    PERFORM private.notify_class_students_timetable_change(
      v_row.school_id,
      v_row.class_id,
      v_row.academic_year_id,
      'Class Timetable Updated',
      pg_catalog.format(
        'Your class timetable for %s%s was updated. Open My Timetable to check your latest schedule.',
        coalesce(v_row.class_name, 'your class'),
        CASE WHEN v_row.year_label IS NOT NULL THEN ' (' || v_row.year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_students_timetable_lessons_update_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT DISTINCT
      tt.school_id,
      tt.class_id,
      tt.academic_year_id,
      nullif(pg_catalog.btrim(class_row.name), '') AS class_name,
      nullif(pg_catalog.btrim(year_row.year_label), '') AS year_label
    FROM (
      SELECT school_id, timetable_id FROM new_rows
      UNION
      SELECT school_id, timetable_id FROM old_rows
    ) AS target
    JOIN public.timetables AS tt
      ON tt.id = target.timetable_id
     AND tt.school_id = target.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = tt.class_id
     AND class_row.school_id = tt.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = tt.academic_year_id
     AND year_row.school_id = tt.school_id
    WHERE tt.class_id IS NOT NULL
  LOOP
    PERFORM private.notify_class_students_timetable_change(
      v_row.school_id,
      v_row.class_id,
      v_row.academic_year_id,
      'Class Timetable Updated',
      pg_catalog.format(
        'Your class timetable for %s%s was updated. Open My Timetable to check your latest schedule.',
        coalesce(v_row.class_name, 'your class'),
        CASE WHEN v_row.year_label IS NOT NULL THEN ' (' || v_row.year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_students_timetable_lessons_delete_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT DISTINCT
      tt.school_id,
      tt.class_id,
      tt.academic_year_id,
      nullif(pg_catalog.btrim(class_row.name), '') AS class_name,
      nullif(pg_catalog.btrim(year_row.year_label), '') AS year_label
    FROM deleted_rows AS lesson
    JOIN public.timetables AS tt
      ON tt.id = lesson.timetable_id
     AND tt.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = tt.class_id
     AND class_row.school_id = tt.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = tt.academic_year_id
     AND year_row.school_id = tt.school_id
    WHERE tt.class_id IS NOT NULL
  LOOP
    PERFORM private.notify_class_students_timetable_change(
      v_row.school_id,
      v_row.class_id,
      v_row.academic_year_id,
      'Class Timetable Updated',
      pg_catalog.format(
        'Your class timetable for %s%s was updated. Open My Timetable to check your current lesson slots.',
        coalesce(v_row.class_name, 'your class'),
        CASE WHEN v_row.year_label IS NOT NULL THEN ' (' || v_row.year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_students_timetable_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_old_status text := lower(pg_catalog.btrim(coalesce(OLD.status, '')));
  v_new_status text := lower(pg_catalog.btrim(coalesce(NEW.status, '')));
  v_class_name text;
  v_year_label text;
BEGIN
  IF NEW.class_id IS NULL OR NEW.school_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_new_status <> 'active' THEN
      RETURN NEW;
    END IF;
  ELSIF v_old_status = v_new_status OR v_new_status <> 'active' THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(c.name), ''),
    nullif(pg_catalog.btrim(y.year_label), '')
  INTO v_class_name, v_year_label
  FROM (SELECT NEW.class_id, NEW.academic_year_id) AS ref
  LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = NEW.school_id
  LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = NEW.school_id;

  PERFORM private.notify_class_students_timetable_change(
    NEW.school_id,
    NEW.class_id,
    NEW.academic_year_id,
    'Class Timetable Published',
    pg_catalog.format(
      'The active timetable for %s%s is now published. Open My Timetable to view your classes.',
      coalesce(v_class_name, 'your class'),
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    )
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_students_timetable_deactivated_deferred()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_class_name text;
  v_year_label text;
  v_new_status text := lower(pg_catalog.btrim(coalesce(NEW.status, '')));
BEGIN
  IF NEW.class_id IS NULL OR NEW.school_id IS NULL THEN
    RETURN NULL;
  END IF;

  -- Skip if another active timetable for the same class/year exists by commit time (e.g. copy/replace).
  IF EXISTS (
    SELECT 1
    FROM public.timetables AS active_tt
    WHERE active_tt.school_id = NEW.school_id
      AND active_tt.class_id = NEW.class_id
      AND active_tt.academic_year_id IS NOT DISTINCT FROM NEW.academic_year_id
      AND lower(pg_catalog.btrim(coalesce(active_tt.status, ''))) = 'active'
  ) THEN
    RETURN NULL;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(c.name), ''),
    nullif(pg_catalog.btrim(y.year_label), '')
  INTO v_class_name, v_year_label
  FROM (SELECT NEW.class_id, NEW.academic_year_id) AS ref
  LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = NEW.school_id
  LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = NEW.school_id;

  PERFORM private.notify_class_students_timetable_change(
    NEW.school_id,
    NEW.class_id,
    NEW.academic_year_id,
    'Class Timetable Updated',
    pg_catalog.format(
      'The timetable for %s%s was set to %s. Check My Timetable for updates.',
      coalesce(v_class_name, 'your class'),
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END,
      initcap(coalesce(nullif(v_new_status, ''), 'Inactive'))
    )
  );

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_students_timetable_deleted_before()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_class_name text;
  v_year_label text;
BEGIN
  IF lower(pg_catalog.btrim(coalesce(OLD.status, ''))) <> 'active'
     OR OLD.school_id IS NULL
     OR OLD.class_id IS NULL THEN
    RETURN OLD;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(c.name), ''),
    nullif(pg_catalog.btrim(y.year_label), '')
  INTO v_class_name, v_year_label
  FROM (SELECT OLD.class_id, OLD.academic_year_id) AS ref
  LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = OLD.school_id
  LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = OLD.school_id;

  PERFORM private.notify_class_students_timetable_change(
    OLD.school_id,
    OLD.class_id,
    OLD.academic_year_id,
    'Class Timetable Removed',
    pg_catalog.format(
      'The active timetable for %s%s was removed. Check My Timetable for updates.',
      coalesce(v_class_name, 'your class'),
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    )
  );

  RETURN OLD;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_students_bell_period_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
  v_period_name text;
BEGIN
  IF OLD.name IS NOT DISTINCT FROM NEW.name
     AND OLD.start_time IS NOT DISTINCT FROM NEW.start_time
     AND OLD.end_time IS NOT DISTINCT FROM NEW.end_time
     AND lower(pg_catalog.btrim(coalesce(OLD.status, '')))
         = lower(pg_catalog.btrim(coalesce(NEW.status, ''))) THEN
    RETURN NEW;
  END IF;

  v_period_name := coalesce(nullif(pg_catalog.btrim(coalesce(NEW.name, '')), ''), 'Bell Period');

  FOR v_row IN
    SELECT DISTINCT
      tt.school_id,
      tt.class_id,
      tt.academic_year_id
    FROM public.timetable_lessons AS lesson
    JOIN public.timetables AS tt
      ON tt.id = lesson.timetable_id
     AND tt.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    WHERE lesson.period_id = NEW.id
      AND lesson.school_id = NEW.school_id
      AND tt.class_id IS NOT NULL
  LOOP
    PERFORM private.notify_class_students_timetable_change(
      v_row.school_id,
      v_row.class_id,
      v_row.academic_year_id,
      'Bell Schedule Updated',
      pg_catalog.format(
        '%s schedule was updated (%s – %s, status: %s). Check My Timetable for updated class times.',
        v_period_name,
        coalesce(NEW.start_time::text, '--:--'),
        coalesce(NEW.end_time::text, '--:--'),
        coalesce(NEW.status, 'Active')
      )
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_students_timetable_lessons_insert_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_students_timetable_lessons_update_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_students_timetable_lessons_delete_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_students_timetable_published() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_students_timetable_deactivated_deferred() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_students_timetable_deleted_before() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_students_bell_period_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS timetable_lessons_notify_students_insert_stmt ON public.timetable_lessons;
CREATE TRIGGER timetable_lessons_notify_students_insert_stmt
  AFTER INSERT ON public.timetable_lessons
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_students_timetable_lessons_insert_stmt();

DROP TRIGGER IF EXISTS timetable_lessons_notify_students_update_stmt ON public.timetable_lessons;
CREATE TRIGGER timetable_lessons_notify_students_update_stmt
  AFTER UPDATE ON public.timetable_lessons
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_students_timetable_lessons_update_stmt();

DROP TRIGGER IF EXISTS timetable_lessons_notify_students_delete_stmt ON public.timetable_lessons;
CREATE TRIGGER timetable_lessons_notify_students_delete_stmt
  AFTER DELETE ON public.timetable_lessons
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_students_timetable_lessons_delete_stmt();

DROP TRIGGER IF EXISTS timetables_notify_students_published ON public.timetables;
CREATE TRIGGER timetables_notify_students_published
  AFTER INSERT OR UPDATE OF status ON public.timetables
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_students_timetable_published();

DROP TRIGGER IF EXISTS timetables_notify_students_deactivated_deferred ON public.timetables;
CREATE CONSTRAINT TRIGGER timetables_notify_students_deactivated_deferred
  AFTER UPDATE ON public.timetables
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    lower(pg_catalog.btrim(coalesce(OLD.status, ''))) = 'active'
    AND lower(pg_catalog.btrim(coalesce(NEW.status, ''))) <> 'active'
  )
  EXECUTE FUNCTION private.notify_students_timetable_deactivated_deferred();

DROP TRIGGER IF EXISTS timetables_notify_students_before_delete ON public.timetables;
CREATE TRIGGER timetables_notify_students_before_delete
  BEFORE DELETE ON public.timetables
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_students_timetable_deleted_before();

DROP TRIGGER IF EXISTS periods_notify_students_on_update ON public.periods;
CREATE TRIGGER periods_notify_students_on_update
  AFTER UPDATE OF name, start_time, end_time, status ON public.periods
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_students_bell_period_change();

-- ============================================================================
-- 2 & 3 Scheduled Processor:
--   - Library Book Due Soon (1 day left), Due Today & Overdue Reminder (`student_library_due_alert`)
--   - Fee Due-Date Reminder before term deadline or exam clearance (`student_fee_due_reminder`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_student_workflow_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_total_inserted integer := 0;
  v_lib record;
  v_overdue_days integer;
  v_bucket text;
  v_dedup_key text;
  v_title text;
  v_message text;
  v_fee record;
  v_days_until integer;
  v_amt_label text;
  v_month_bucket text := pg_catalog.to_char(CURRENT_DATE::timestamptz, 'YYYY-MM'::text);
BEGIN
  -- Prune expired dedup keys beyond 45 days.
  DELETE FROM private.notification_dispatch_log
  WHERE created_at < now() - interval '45 days';

  -- A. Library Book Due Soon (1 day left), Due Today, & Overdue (`student_library_due_alert`)
  FOR v_lib IN
    SELECT
      bb.id AS borrowing_id,
      coalesce(bb.school_id, stu_prof.school_id) AS school_id,
      bb.borrower_id AS student_id,
      bb.due_date::date AS due_day,
      coalesce(nullif(pg_catalog.btrim(b.title), ''), 'Library Book') AS book_title
    FROM public.book_borrowings AS bb
    JOIN public.students AS st
      ON st.id = bb.borrower_id
    JOIN public.profiles AS stu_prof
      ON stu_prof.id = bb.borrower_id
    JOIN public.schools AS s
      ON s.id = coalesce(bb.school_id, stu_prof.school_id)
     AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
    LEFT JOIN public.books AS b
      ON b.id = bb.book_id
    WHERE lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed'
      AND bb.due_date IS NOT NULL
      AND bb.due_date::date <= (CURRENT_DATE + 1)
      AND lower(pg_catalog.btrim(coalesce(stu_prof.role, ''))) = 'student'
      AND lower(pg_catalog.btrim(coalesce(stu_prof.status, ''))) = 'active'
      AND coalesce(stu_prof.is_archived, false) = false
  LOOP
    IF v_lib.due_day = (CURRENT_DATE + 1) THEN
      v_bucket := 'due_tomorrow';
      v_title := 'Library Book Due Tomorrow';
      v_message := '"' || v_lib.book_title || '" is due tomorrow (' || v_lib.due_day::text
        || '). Please return it to the school library on time.';
    ELSIF v_lib.due_day = CURRENT_DATE THEN
      v_bucket := 'due_today';
      v_title := 'Library Book Due Today';
      v_message := '"' || v_lib.book_title || '" is due today (' || v_lib.due_day::text
        || '). Please return it before the library closes.';
    ELSE
      v_overdue_days := (CURRENT_DATE - v_lib.due_day);
      v_bucket := 'overdue_' || CASE
        WHEN v_overdue_days >= 14 THEN '14d'
        WHEN v_overdue_days >= 7 THEN '7d'
        WHEN v_overdue_days >= 3 THEN '3d'
        ELSE '1d'
      END;
      v_title := 'Overdue Library Book';
      v_message := '"' || v_lib.book_title || '" is ' || v_overdue_days::text || ' day'
        || CASE WHEN v_overdue_days = 1 THEN '' ELSE 's' END
        || ' overdue (was due ' || v_lib.due_day::text
        || '). Return it promptly to avoid late penalties or term holds.';
    END IF;

    v_dedup_key := 'student_lib_due:' || v_lib.borrowing_id::text || ':' || v_bucket
      || ':' || v_lib.student_id::text;

    IF private.claim_student_notification(v_dedup_key) THEN
      INSERT INTO public.notifications (
        school_id, user_id, title, message, type, is_read
      ) VALUES (
        v_lib.school_id,
        v_lib.student_id,
        v_title,
        pg_catalog.left(v_message, 240),
        'student_library_due_alert',
        false
      );
      v_total_inserted := v_total_inserted + 1;
    END IF;
  END LOOP;

  -- B. Fee Due-Date Reminder (`student_fee_due_reminder`)
  -- Triggers before term fee deadline (0-5d), upcoming exam/assessment clearance (0-5d),
  -- or overdue/unpaid billing cycle (past term end or 25+ days unpaid).
  FOR v_fee IN
    SELECT
      sf.id AS fee_id,
      sf.school_id,
      sf.student_id,
      coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0)) AS owed_balance,
      coalesce(
        nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(sf.currency_code, ''))), ''),
        nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(fs.currency_code, ''))), ''),
        ''
      ) AS currency_code,
      nullif(t.end_date::text, '')::date AS term_end_date,
      nullif(pg_catalog.btrim(t.name), '') AS term_name,
      nullif(pg_catalog.btrim(ay.year_label), '') AS year_label,
      sf.created_at,
      exam.id AS exam_id,
      exam.name AS exam_name,
      exam.target_date AS exam_date
    FROM public.student_fees AS sf
    JOIN public.schools AS s
      ON s.id = sf.school_id
     AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
    JOIN public.students AS st
      ON st.id = sf.student_id
    JOIN public.profiles AS stu_prof
      ON stu_prof.id = sf.student_id
     AND stu_prof.school_id = sf.school_id
    LEFT JOIN public.terms AS t
      ON t.id = sf.term_id
     AND t.school_id = sf.school_id
    LEFT JOIN public.academic_years AS ay
      ON ay.id = sf.academic_year_id
     AND ay.school_id = sf.school_id
    LEFT JOIN public.fee_structures AS fs
      ON fs.id = sf.fee_structure_id
    LEFT JOIN LATERAL (
      SELECT
        a.id,
        nullif(pg_catalog.btrim(a.name), '') AS name,
        CASE
          WHEN a.start_date IS NOT NULL
           AND (a.start_date::date - CURRENT_DATE) BETWEEN 0 AND 5
            THEN a.start_date::date
          ELSE a.end_date::date
        END AS target_date
      FROM public.assessments AS a
      WHERE a.school_id = sf.school_id
        AND (sf.academic_year_id IS NULL OR a.academic_year_id = sf.academic_year_id)
        AND lower(pg_catalog.btrim(coalesce(a.status, ''))) = 'active'
        AND (
          (a.start_date IS NOT NULL AND (a.start_date::date - CURRENT_DATE) BETWEEN 0 AND 5)
          OR (a.end_date IS NOT NULL AND (a.end_date::date - CURRENT_DATE) BETWEEN 0 AND 5)
        )
      ORDER BY
        (lower(pg_catalog.btrim(coalesce(a.name, ''))) ~ '(exam|final|midterm|clearance|test)') DESC,
        CASE
          WHEN a.start_date IS NOT NULL
           AND (a.start_date::date - CURRENT_DATE) BETWEEN 0 AND 5
            THEN a.start_date::date
          ELSE a.end_date::date
        END ASC
      LIMIT 1
    ) AS exam ON true
    WHERE lower(pg_catalog.btrim(coalesce(sf.status::text, ''))) IN ('unpaid', 'partial')
      AND coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0)) > 0
      AND lower(pg_catalog.btrim(coalesce(stu_prof.role, ''))) = 'student'
      AND lower(pg_catalog.btrim(coalesce(stu_prof.status, ''))) = 'active'
      AND coalesce(stu_prof.is_archived, false) = false
      AND NOT EXISTS (
        SELECT 1
        FROM public.student_enrollments AS se
        WHERE se.school_id = sf.school_id
          AND se.student_id = sf.student_id
          AND se.academic_year_id IS NOT DISTINCT FROM sf.academic_year_id
          AND se.term_id IS NOT DISTINCT FROM sf.term_id
          AND lower(pg_catalog.btrim(coalesce(se.enrollment_status::text, '')))
              IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
      )
      AND (
        (nullif(t.end_date::text, '') IS NOT NULL AND nullif(t.end_date::text, '')::date <= (CURRENT_DATE + 5))
        OR exam.id IS NOT NULL
        OR sf.created_at <= now() - interval '25 days'
      )
  LOOP
    v_amt_label := private.format_student_money(v_fee.owed_balance, v_fee.currency_code);

    IF v_fee.term_end_date IS NOT NULL
       AND (v_fee.term_end_date - CURRENT_DATE) BETWEEN 0 AND 5 THEN
      v_days_until := (v_fee.term_end_date - CURRENT_DATE);
      v_bucket := 'term_end_5d';
      v_title := CASE
        WHEN v_days_until = 0 THEN 'Fee Balance Due Today'
        ELSE 'Fee Balance Due in ' || v_days_until::text || ' Day'
             || CASE WHEN v_days_until = 1 THEN '' ELSE 's' END
      END;
      v_message := 'You have an outstanding fee balance of ' || v_amt_label
        || CASE WHEN v_fee.term_name IS NOT NULL THEN ' for ' || v_fee.term_name ELSE '' END
        || CASE WHEN v_fee.year_label IS NOT NULL THEN ' (' || v_fee.year_label || ')' ELSE '' END
        || ', due before term closes on ' || v_fee.term_end_date::text || '. Open My Fees for details.';
    ELSIF v_fee.exam_id IS NOT NULL THEN
      v_bucket := 'exam:' || v_fee.exam_id::text || ':' || v_fee.exam_date::text;
      v_title := 'Exam Clearance Fee Reminder';
      v_message := 'Your unpaid fee balance of ' || v_amt_label
        || CASE WHEN v_fee.term_name IS NOT NULL THEN ' (' || v_fee.term_name || ')' ELSE '' END
        || ' should be cleared before ' || coalesce(v_fee.exam_name, 'upcoming exams')
        || ' (' || v_fee.exam_date::text || '). Open My Fees to check your balance.';
    ELSE
      v_bucket := 'cycle_' || v_month_bucket;
      v_title := 'Fee Payment Reminder';
      v_message := 'Reminder: your remaining fee balance is ' || v_amt_label
        || CASE WHEN v_fee.term_name IS NOT NULL THEN ' for ' || v_fee.term_name ELSE '' END
        || CASE WHEN v_fee.year_label IS NOT NULL THEN ' (' || v_fee.year_label || ')' ELSE '' END
        || '. Please clear your balance with the school finance office.';
    END IF;

    v_dedup_key := 'student_fee_due:' || v_fee.fee_id::text || ':' || v_bucket
      || ':' || v_fee.student_id::text;

    IF private.claim_student_notification(v_dedup_key) THEN
      INSERT INTO public.notifications (
        school_id, user_id, title, message, type, is_read
      ) VALUES (
        v_fee.school_id,
        v_fee.student_id,
        v_title,
        pg_catalog.left(v_message, 240),
        'student_fee_due_reminder',
        false
      );
      v_total_inserted := v_total_inserted + 1;
    END IF;
  END LOOP;

  RETURN v_total_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_student_workflow_notifications()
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
      WHERE j.jobname = 'notify-student-workflow-alerts'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'notify-student-workflow-alerts',
      '*/15 * * * *',
      'SELECT private.process_student_workflow_notifications();'
    );
  END IF;
END
$cron$;

-- Prevent spoofed client inserts for Student workflow notification types.
DROP POLICY IF EXISTS "Only database events create student workflow notices"
  ON public.notifications;
CREATE POLICY "Only database events create student workflow notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'student_library_due_alert',
      'student_timetable_update',
      'student_fee_due_reminder'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
