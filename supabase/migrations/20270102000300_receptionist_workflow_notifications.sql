-- Receptionist workflow notifications:
--   1. receptionist_late_arrival      : Copies active Receptionists when a parent submits an attendance late_arrival or absence notice
--   2. front_desk_closing_reminder    : End-of-day reminder listing open front_desk_visits still in 'checked_in' status near/after closing or open 4h+
--   3. front_desk_student_onboarding  : Heads-up for ID check & welcome orientation when a new student enrolls or an incoming transfer completes

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Shared deduplication store across scheduled workflow jobs and trigger guards.
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_receptionist_notification(p_dedup_key text)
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

REVOKE ALL ON FUNCTION private.claim_receptionist_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for Receptionist workflow triggers and closing checks.
CREATE INDEX IF NOT EXISTS profiles_school_role_status_idx
  ON public.profiles (school_id, role, status);

CREATE INDEX IF NOT EXISTS front_desk_visits_open_status_idx
  ON public.front_desk_visits (school_id, status, checked_in_at)
  WHERE status = 'checked_in' AND checked_out_at IS NULL;

CREATE INDEX IF NOT EXISTS student_enrollments_school_student_created_idx
  ON public.student_enrollments (school_id, student_id, created_at);

-- Shared active-receptionist notifier with optional per-user deduplication prefix.
CREATE OR REPLACE FUNCTION private.notify_active_school_receptionists(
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
  v_receptionist record;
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

  FOR v_receptionist IN
    SELECT rec.id
    FROM public.profiles AS rec
    WHERE rec.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(rec.role, ''))) = 'receptionist'
      AND lower(pg_catalog.btrim(coalesce(rec.status, ''))) = 'active'
      AND coalesce(rec.is_archived, false) = false
      AND (p_exclude_user_id IS NULL OR rec.id IS DISTINCT FROM p_exclude_user_id)
  LOOP
    IF p_dedup_prefix IS NOT NULL AND pg_catalog.btrim(p_dedup_prefix) <> '' THEN
      v_dedup_key := p_dedup_prefix || ':' || v_receptionist.id::text;
      IF NOT private.claim_receptionist_notification(v_dedup_key) THEN
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      p_school_id,
      v_receptionist.id,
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

REVOKE ALL ON FUNCTION private.notify_active_school_receptionists(uuid, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. Parent Late-Arrival / Excuse Notice (`receptionist_late_arrival`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_receptionist_late_arrival_notice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_topic text := lower(pg_catalog.btrim(coalesce(NEW.topic, '')));
  v_category text := lower(pg_catalog.btrim(coalesce(NEW.category, '')));
  v_student_name text;
  v_student_code text;
  v_class_name text;
  v_student_label text;
  v_when_label text;
  v_subject text;
  v_title text;
  v_message text;
BEGIN
  IF NEW.school_id IS NULL
     OR NEW.student_id IS NULL
     OR v_category <> 'attendance'
     OR v_topic NOT IN ('late_arrival', 'absence') THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(p.full_name), ''),
    nullif(pg_catalog.btrim(st.student_id::text), ''),
    nullif(pg_catalog.btrim(c.name), '')
  INTO v_student_name, v_student_code, v_class_name
  FROM public.students AS st
  LEFT JOIN public.profiles AS p
    ON p.id = st.id
  LEFT JOIN public.classes AS c
    ON c.id = st.class_id
  WHERE st.id = NEW.student_id
    AND st.school_id = NEW.school_id
  LIMIT 1;

  v_student_label := coalesce(v_student_name, 'Student');
  IF v_student_code IS NOT NULL AND v_class_name IS NOT NULL THEN
    v_student_label := v_student_label || ' (' || v_student_code || ', ' || v_class_name || ')';
  ELSIF v_student_code IS NOT NULL THEN
    v_student_label := v_student_label || ' (' || v_student_code || ')';
  ELSIF v_class_name IS NOT NULL THEN
    v_student_label := v_student_label || ' (' || v_class_name || ')';
  END IF;

  v_when_label := coalesce(nullif(NEW.event_date::text, ''), 'today');
  IF NEW.estimated_arrival IS NOT NULL THEN
    v_when_label := v_when_label || ' (ETA '
      || pg_catalog.to_char((coalesce(NEW.event_date, CURRENT_DATE) + NEW.estimated_arrival)::timestamp, 'HH12:MI AM'::text)
      || ')';
  END IF;

  v_subject := nullif(pg_catalog.btrim(coalesce(NEW.subject, '')), '');

  IF v_topic = 'late_arrival' THEN
    v_title := 'Late Arrival Notice (Front Desk)';
    v_message := v_student_label || ' is expected to arrive late on ' || v_when_label;
  ELSE
    v_title := 'Student Excuse / Absence Notice';
    v_message := v_student_label || ' was reported absent/excused for ' || v_when_label;
  END IF;

  IF v_subject IS NOT NULL THEN
    v_message := v_message || ': ' || v_subject || '.';
  ELSE
    v_message := v_message || '.';
  END IF;

  PERFORM private.notify_active_school_receptionists(
    NEW.school_id,
    v_title,
    v_message,
    'receptionist_late_arrival',
    NEW.sender_id,
    'recept_late_notice:' || NEW.id::text
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_receptionist_late_arrival_notice()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS parent_messages_notify_receptionist_late_arrival ON public.parent_messages;
CREATE TRIGGER parent_messages_notify_receptionist_late_arrival
  AFTER INSERT ON public.parent_messages
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_receptionist_late_arrival_notice();

-- ============================================================================
-- 3. New Enrollment / Incoming Transfer Student (`front_desk_student_onboarding`)
-- ============================================================================
-- Case A: Incoming transfer accepted into a receiving school.
CREATE OR REPLACE FUNCTION private.notify_receptionist_transfer_onboarding()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_student_name text;
  v_student_code text;
  v_class_name text;
  v_student_label text;
  v_message text;
  v_onboarding_claim_key text;
BEGIN
  IF NEW.target_school_id IS NULL
     OR NEW.target_student_id IS NULL
     OR lower(pg_catalog.btrim(coalesce(NEW.status::text, ''))) <> 'completed'
     OR lower(pg_catalog.btrim(coalesce(OLD.status::text, ''))) = 'completed' THEN
    RETURN NEW;
  END IF;

  v_onboarding_claim_key :=
    'recept_onboarding_claim:' || NEW.target_school_id::text || ':' || NEW.target_student_id::text;
  IF NOT private.claim_receptionist_notification(v_onboarding_claim_key) THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(p.full_name), ''),
    coalesce(nullif(pg_catalog.btrim(NEW.target_student_code), ''), nullif(pg_catalog.btrim(st.student_id::text), '')),
    nullif(pg_catalog.btrim(c.name), '')
  INTO v_student_name, v_student_code, v_class_name
  FROM public.students AS st
  LEFT JOIN public.profiles AS p
    ON p.id = st.id
  LEFT JOIN public.classes AS c
    ON c.id = st.class_id
  WHERE st.id = NEW.target_student_id
  LIMIT 1;

  IF v_class_name IS NULL THEN
    SELECT nullif(pg_catalog.btrim(c.name), '')
    INTO v_class_name
    FROM public.student_enrollments AS se
    JOIN public.classes AS c ON c.id = se.class_id
    WHERE se.school_id = NEW.target_school_id
      AND se.student_id = NEW.target_student_id
    ORDER BY se.created_at DESC
    LIMIT 1;
  END IF;

  v_student_label := coalesce(v_student_name, 'Transfer student');
  IF v_student_code IS NOT NULL AND v_class_name IS NOT NULL THEN
    v_student_label := v_student_label || ' (' || v_student_code || ', ' || v_class_name || ')';
  ELSIF v_student_code IS NOT NULL THEN
    v_student_label := v_student_label || ' (' || v_student_code || ')';
  ELSIF v_class_name IS NOT NULL THEN
    v_student_label := v_student_label || ' (' || v_class_name || ')';
  END IF;

  v_message := 'Incoming transfer student ' || v_student_label
    || ' joined the campus. Prepare ID check and welcome orientation at Front Desk.';

  PERFORM private.notify_active_school_receptionists(
    NEW.target_school_id,
    'Incoming Transfer Student — Front Desk Check',
    v_message,
    'front_desk_student_onboarding',
    NEW.accepted_by,
    NULL
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_receptionist_transfer_onboarding()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_transfers_notify_receptionist_onboarding ON public.student_transfers;
CREATE TRIGGER student_transfers_notify_receptionist_onboarding
  AFTER UPDATE ON public.student_transfers
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_receptionist_transfer_onboarding();

-- Case B1: Brand-new student record created directly (e.g., via Students module).
CREATE OR REPLACE FUNCTION private.notify_receptionist_new_student_onboarding()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_group record;
  v_single_name text;
  v_single_code text;
  v_single_class text;
  v_class_summary text;
  v_message text;
BEGIN
  FOR v_group IN
    WITH candidates AS (
      SELECT DISTINCT
        r.school_id,
        r.id AS student_id,
        r.class_id,
        r.student_id AS student_code
      FROM inserted_rows AS r
      WHERE r.school_id IS NOT NULL
        AND r.id IS NOT NULL
        AND coalesce(r.is_archived, false) = false
        AND NOT EXISTS (
          SELECT 1
          FROM public.student_transfers AS st
          WHERE st.source_student_id = r.id
            AND (
              lower(pg_catalog.btrim(coalesce(st.status::text, ''))) = 'code_issued'
              OR (
                st.target_school_id = r.school_id
                AND lower(pg_catalog.btrim(coalesce(st.status::text, ''))) = 'completed'
              )
            )
        )
    ),
    claimed AS (
      SELECT
        cand.*,
        private.claim_receptionist_notification(
          'recept_onboarding_claim:' || cand.school_id::text || ':' || cand.student_id::text
        ) AS did_claim
      FROM candidates AS cand
    )
    SELECT
      c.school_id,
      count(*) AS student_count,
      min(c.student_id::text)::uuid AS sample_student_id
    FROM claimed AS c
    WHERE c.did_claim
    GROUP BY c.school_id
  LOOP
    IF v_group.student_count = 1 THEN
      SELECT
        nullif(pg_catalog.btrim(p.full_name), ''),
        nullif(pg_catalog.btrim(r.student_id::text), ''),
        nullif(pg_catalog.btrim(cl.name), '')
      INTO v_single_name, v_single_code, v_single_class
      FROM inserted_rows AS r
      LEFT JOIN public.profiles AS p ON p.id = r.id
      LEFT JOIN public.classes AS cl ON cl.id = r.class_id
      WHERE r.school_id = v_group.school_id
        AND r.id = v_group.sample_student_id
      LIMIT 1;

      v_message := 'New student ' || coalesce(v_single_name, 'enrolled student')
        || CASE
             WHEN v_single_code IS NOT NULL AND v_single_class IS NOT NULL
               THEN ' (' || v_single_code || ', ' || v_single_class || ')'
             WHEN v_single_code IS NOT NULL THEN ' (' || v_single_code || ')'
             WHEN v_single_class IS NOT NULL THEN ' (' || v_single_class || ')'
             ELSE ''
           END
        || ' was registered. Prepare ID check and welcome orientation at Front Desk.';
    ELSE
      WITH distinct_classes AS (
        SELECT DISTINCT coalesce(nullif(pg_catalog.btrim(cl.name), ''), 'Class') AS class_name
        FROM inserted_rows AS r
        LEFT JOIN public.classes AS cl ON cl.id = r.class_id
        WHERE r.school_id = v_group.school_id
      ),
      numbered AS (
        SELECT class_name, row_number() OVER (ORDER BY class_name) AS rn, count(*) OVER () AS total_classes
        FROM distinct_classes
      )
      SELECT
        pg_catalog.string_agg(class_name, ', '::text ORDER BY rn)
          || CASE WHEN max(total_classes) > 2 THEN ' (+' || (max(total_classes) - 2)::text || ' more)' ELSE '' END
      INTO v_class_summary
      FROM numbered
      WHERE rn <= 2;

      v_message := v_group.student_count::text
        || ' new students were registered'
        || CASE WHEN v_class_summary IS NOT NULL THEN ' (' || v_class_summary || ')' ELSE '' END
        || '. Prepare ID checks and welcome orientation at Front Desk.';
    END IF;

    PERFORM private.notify_active_school_receptionists(
      v_group.school_id,
      'New Student — Front Desk Check',
      v_message,
      'front_desk_student_onboarding',
      NULL,
      NULL
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_receptionist_new_student_onboarding()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS students_notify_receptionist_onboarding_stmt ON public.students;
CREATE TRIGGER students_notify_receptionist_onboarding_stmt
  AFTER INSERT ON public.students
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_receptionist_new_student_onboarding();

-- Case B2: First-time student_enrollments row (captures direct enrollments not already notified via students/transfer).
CREATE OR REPLACE FUNCTION private.notify_receptionist_first_enrollment_onboarding()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_group record;
  v_single_name text;
  v_single_code text;
  v_single_class text;
  v_class_summary text;
  v_message text;
BEGIN
  FOR v_group IN
    WITH candidates AS (
      SELECT DISTINCT
        r.school_id,
        r.student_id,
        r.class_id
      FROM inserted_rows AS r
      WHERE r.school_id IS NOT NULL
        AND r.student_id IS NOT NULL
        AND lower(pg_catalog.btrim(coalesce(r.enrollment_status::text, 'normal')))
            IN ('normal', 'enrolled', 'new', 'active')
        AND NOT EXISTS (
          SELECT 1
          FROM public.student_enrollments AS prior
          WHERE prior.school_id = r.school_id
            AND prior.student_id = r.student_id
            AND prior.id <> r.id
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.student_transfers AS st
          WHERE st.source_student_id = r.student_id
            AND (
              lower(pg_catalog.btrim(coalesce(st.status::text, ''))) = 'code_issued'
              OR (
                st.target_school_id = r.school_id
                AND lower(pg_catalog.btrim(coalesce(st.status::text, ''))) = 'completed'
                AND st.completed_at >= now() - interval '10 minutes'
              )
            )
        )
    ),
    claimed AS (
      SELECT
        cand.*,
        private.claim_receptionist_notification(
          'recept_onboarding_claim:' || cand.school_id::text || ':' || cand.student_id::text
        ) AS did_claim
      FROM candidates AS cand
    )
    SELECT
      c.school_id,
      count(*) AS student_count,
      min(c.student_id::text)::uuid AS sample_student_id
    FROM claimed AS c
    WHERE c.did_claim
    GROUP BY c.school_id
  LOOP
    IF v_group.student_count = 1 THEN
      SELECT
        nullif(pg_catalog.btrim(p.full_name), ''),
        nullif(pg_catalog.btrim(st.student_id::text), ''),
        nullif(pg_catalog.btrim(cl.name), '')
      INTO v_single_name, v_single_code, v_single_class
      FROM inserted_rows AS r
      LEFT JOIN public.students AS st ON st.id = r.student_id
      LEFT JOIN public.profiles AS p ON p.id = r.student_id
      LEFT JOIN public.classes AS cl ON cl.id = r.class_id
      WHERE r.school_id = v_group.school_id
        AND r.student_id = v_group.sample_student_id
      LIMIT 1;

      v_message := 'New student ' || coalesce(v_single_name, 'enrolled student')
        || CASE
             WHEN v_single_code IS NOT NULL AND v_single_class IS NOT NULL
               THEN ' (' || v_single_code || ', ' || v_single_class || ')'
             WHEN v_single_code IS NOT NULL THEN ' (' || v_single_code || ')'
             WHEN v_single_class IS NOT NULL THEN ' (' || v_single_class || ')'
             ELSE ''
           END
        || ' was enrolled. Prepare ID check and welcome orientation at Front Desk.';
    ELSE
      WITH distinct_classes AS (
        SELECT DISTINCT coalesce(nullif(pg_catalog.btrim(cl.name), ''), 'Class') AS class_name
        FROM inserted_rows AS r
        LEFT JOIN public.classes AS cl ON cl.id = r.class_id
        WHERE r.school_id = v_group.school_id
      ),
      numbered AS (
        SELECT class_name, row_number() OVER (ORDER BY class_name) AS rn, count(*) OVER () AS total_classes
        FROM distinct_classes
      )
      SELECT
        pg_catalog.string_agg(class_name, ', '::text ORDER BY rn)
          || CASE WHEN max(total_classes) > 2 THEN ' (+' || (max(total_classes) - 2)::text || ' more)' ELSE '' END
      INTO v_class_summary
      FROM numbered
      WHERE rn <= 2;

      v_message := v_group.student_count::text
        || ' new students were enrolled'
        || CASE WHEN v_class_summary IS NOT NULL THEN ' (' || v_class_summary || ')' ELSE '' END
        || '. Prepare ID checks and welcome orientation at Front Desk.';
    END IF;

    PERFORM private.notify_active_school_receptionists(
      v_group.school_id,
      'New Student — Front Desk Check',
      v_message,
      'front_desk_student_onboarding',
      NULL,
      NULL
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_receptionist_first_enrollment_onboarding()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_enrollments_notify_receptionist_onboarding_stmt ON public.student_enrollments;
CREATE TRIGGER student_enrollments_notify_receptionist_onboarding_stmt
  AFTER INSERT ON public.student_enrollments
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_receptionist_first_enrollment_onboarding();

-- ============================================================================
-- 2. Visitors Still Checked In Near Closing (`front_desk_closing_reminder`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_receptionist_workflow_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_total_inserted integer := 0;
  v_school record;
  v_closing_time time;
  v_near_closing boolean;
  v_now_time time := (now() AT TIME ZONE 'UTC'::text)::time;
  v_open_count bigint;
  v_visitor_summary text;
  v_dedup_prefix text;
  v_message text;
BEGIN
  FOR v_school IN
    SELECT DISTINCT s.id
    FROM public.schools AS s
    JOIN public.front_desk_visits AS fdv
      ON fdv.school_id = s.id
     AND lower(pg_catalog.btrim(coalesce(fdv.status, ''))) = 'checked_in'
     AND fdv.checked_out_at IS NULL
    WHERE lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
  LOOP
    SELECT max(
      CASE
        WHEN pg_catalog.btrim(coalesce(per.end_time::text, '')) ~ '^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$'
          THEN pg_catalog.btrim(per.end_time::text)::time
        ELSE NULL
      END
    )
    INTO v_closing_time
    FROM public.periods AS per
    WHERE per.school_id = v_school.id
      AND lower(pg_catalog.btrim(coalesce(per.status::text, 'active'))) = 'active'
      AND lower(coalesce(per.name, '')) !~ '(break|recess|lunch)';

    v_closing_time := coalesce(v_closing_time, '16:00:00'::time);
    IF v_closing_time < '00:30:00'::time THEN
      v_near_closing := (v_now_time >= v_closing_time);
    ELSE
      v_near_closing := (v_now_time >= (v_closing_time - interval '30 minutes')::time);
    END IF;

    WITH open_visits AS (
      SELECT
        coalesce(nullif(pg_catalog.btrim(fdv.visitor_name), ''), 'Visitor') AS visitor_name,
        fdv.checked_in_at,
        row_number() OVER (ORDER BY fdv.checked_in_at ASC, fdv.id ASC) AS rn,
        count(*) OVER () AS total_open,
        bool_or(
          fdv.checked_in_at <= now() - interval '4 hours'
          OR fdv.checked_in_at::date < CURRENT_DATE
        ) OVER () AS has_long_open
      FROM public.front_desk_visits AS fdv
      WHERE fdv.school_id = v_school.id
        AND lower(pg_catalog.btrim(coalesce(fdv.status, ''))) = 'checked_in'
        AND fdv.checked_out_at IS NULL
    )
    SELECT
      max(ov.total_open)::bigint,
      pg_catalog.string_agg(
        CASE WHEN ov.rn <= 3 THEN ov.visitor_name END,
        ', '::text ORDER BY ov.rn
      ) || CASE
             WHEN max(ov.total_open) > 3 THEN ' (+' || (max(ov.total_open) - 3)::text || ' more)'
             ELSE ''
           END
    INTO v_open_count, v_visitor_summary
    FROM open_visits AS ov
    WHERE v_near_closing OR ov.has_long_open;

    IF coalesce(v_open_count, 0) > 0 THEN
      v_dedup_prefix := 'recept_visitors_closing:' || v_school.id::text || ':' || CURRENT_DATE::text;
      v_message := 'Front Desk reminder: ' || v_open_count::text
        || CASE WHEN v_open_count = 1 THEN ' visitor is ' ELSE ' visitors are ' END
        || 'still checked in (' || coalesce(v_visitor_summary, 'Visitor')
        || '). Please check them out before closing.';

      v_total_inserted := v_total_inserted + private.notify_active_school_receptionists(
        v_school.id,
        'Visitors Still Checked In',
        v_message,
        'front_desk_closing_reminder',
        NULL,
        v_dedup_prefix
      );
    END IF;
  END LOOP;

  RETURN v_total_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_receptionist_workflow_notifications()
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
      WHERE j.jobname = 'notify-receptionist-workflow-alerts'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'notify-receptionist-workflow-alerts',
      '*/15 * * * *',
      'SELECT private.process_receptionist_workflow_notifications();'
    );
  END IF;
END
$cron$;

-- Prevent spoofed client inserts for Receptionist workflow notification types.
DROP POLICY IF EXISTS "Only database events create receptionist workflow notices"
  ON public.notifications;
CREATE POLICY "Only database events create receptionist workflow notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'receptionist_late_arrival',
      'front_desk_closing_reminder',
      'front_desk_student_onboarding'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
