-- Parent high-urgency & safety notifications:
--   1. Clear Absent vs Present attendance messages + 3+ Consecutive Absence Alert (`attendance_absent`, `attendance_present`, `attendance_absence_streak`)
--   2. Proactive Library Book Due Tomorrow / Due Today / Overdue Alert (`library_due_alert`)
--   3. Automated Scheduled Fee Due Reminder (5 days before term end / 25+ days unpaid billing cycle) (`parent_fee_due_reminder`)
--   4. Front Desk Student Early Pickup / Visitor Alert (`parent_front_desk_pickup`)

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Shared deduplication store across scheduled workflow jobs and trigger guards.
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_parent_notification(p_dedup_key text)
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

REVOKE ALL ON FUNCTION private.claim_parent_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for consecutive absences, library due dates, fee dues, and front desk pickups.
CREATE INDEX IF NOT EXISTS attendance_school_submitted_date_idx
  ON public.attendance (school_id, status, date DESC)
  WHERE status = 'submitted';

CREATE INDEX IF NOT EXISTS attendance_records_student_att_idx
  ON public.attendance_records (student_id, attendance_id);

CREATE INDEX IF NOT EXISTS book_borrowings_borrowed_due_date_idx
  ON public.book_borrowings (school_id, status, due_date)
  WHERE status = 'borrowed' AND due_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS parent_student_links_student_active_idx
  ON public.parent_student_links (student_id, school_id, status, parent_user_id);

-- Helper to format numeric currency amounts safely without inventing currency codes.
CREATE OR REPLACE FUNCTION private.format_parent_money(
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

REVOKE ALL ON FUNCTION private.format_parent_money(numeric, text)
  FROM PUBLIC, anon, authenticated;

-- Shared active-parent notifier for a student within an active school.
CREATE OR REPLACE FUNCTION private.notify_student_linked_parents(
  p_school_id uuid,
  p_student_id uuid,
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
  v_parent record;
  v_inserted integer := 0;
  v_dedup_key text;
BEGIN
  IF p_school_id IS NULL OR p_student_id IS NULL THEN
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

  FOR v_parent IN
    SELECT DISTINCT link.parent_user_id AS id
    FROM public.parent_student_links AS link
    JOIN public.profiles AS parent_prof
      ON parent_prof.id = link.parent_user_id
    WHERE link.school_id = p_school_id
      AND link.student_id = p_student_id
      AND lower(pg_catalog.btrim(coalesce(link.status, ''))) = 'active'
      AND link.parent_user_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(parent_prof.role, ''))) = 'parent'
      AND lower(pg_catalog.btrim(coalesce(parent_prof.status, ''))) = 'active'
      AND coalesce(parent_prof.is_archived, false) = false
      AND (p_exclude_user_id IS NULL OR link.parent_user_id IS DISTINCT FROM p_exclude_user_id)
  LOOP
    IF p_dedup_prefix IS NOT NULL AND pg_catalog.btrim(p_dedup_prefix) <> '' THEN
      v_dedup_key := p_dedup_prefix || ':' || v_parent.id::text;
      IF NOT private.claim_parent_notification(v_dedup_key) THEN
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      p_school_id,
      v_parent.id,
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

REVOKE ALL ON FUNCTION private.notify_student_linked_parents(uuid, uuid, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1A. Consecutive Absence Detector (3+ consecutive submitted attendance days)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.check_consecutive_absences_for_headers(
  p_attendance_ids uuid[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_pair record;
  v_streak integer;
  v_latest_date date;
  v_latest_absent boolean;
  v_student_name text;
  v_class_name text;
  v_message text;
  v_inserted integer := 0;
BEGIN
  IF p_attendance_ids IS NULL OR pg_catalog.cardinality(p_attendance_ids) = 0 THEN
    RETURN 0;
  END IF;

  FOR v_pair IN
    SELECT DISTINCT
      att.school_id,
      att.academic_year_id,
      rec.student_id
    FROM public.attendance AS att
    JOIN public.attendance_records AS rec
      ON rec.attendance_id = att.id
     AND rec.school_id = att.school_id
    WHERE att.id = ANY(p_attendance_ids)
      AND att.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(att.status, ''))) = 'submitted'
      AND rec.student_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(rec.status, ''))) = 'absent'
  LOOP
    WITH daily_status AS (
      SELECT
        a.date::date AS att_date,
        bool_or(lower(pg_catalog.btrim(coalesce(ar.status, ''))) = 'present') AS was_present,
        bool_or(lower(pg_catalog.btrim(coalesce(ar.status, ''))) = 'absent') AS was_absent
      FROM public.attendance_records AS ar
      JOIN public.attendance AS a
        ON a.id = ar.attendance_id
       AND a.school_id = ar.school_id
      WHERE ar.school_id = v_pair.school_id
        AND ar.student_id = v_pair.student_id
        AND (v_pair.academic_year_id IS NULL OR a.academic_year_id = v_pair.academic_year_id)
        AND lower(pg_catalog.btrim(coalesce(a.status, ''))) = 'submitted'
        AND a.date IS NOT NULL
      GROUP BY a.date::date
    ),
    ordered AS (
      SELECT
        ds.*,
        row_number() OVER (ORDER BY ds.att_date DESC)::integer AS rn
      FROM daily_status AS ds
      LIMIT 30
    )
    SELECT
      max(CASE WHEN o.rn = 1 THEN o.att_date END),
      coalesce(bool_or(o.rn = 1 AND o.was_absent AND NOT o.was_present), false),
      coalesce(
        min(o.rn) FILTER (WHERE o.was_present OR NOT o.was_absent) - 1,
        count(*)::integer
      )
    INTO v_latest_date, v_latest_absent, v_streak
    FROM ordered AS o;

    IF coalesce(v_latest_absent, false) AND coalesce(v_streak, 0) >= 3 AND v_latest_date IS NOT NULL THEN
      SELECT
        coalesce(nullif(pg_catalog.btrim(p.full_name), ''), nullif(pg_catalog.btrim(st.student_id::text), ''), 'Your student'),
        nullif(pg_catalog.btrim(c.name), '')
      INTO v_student_name, v_class_name
      FROM public.students AS st
      LEFT JOIN public.profiles AS p ON p.id = st.id
      LEFT JOIN public.classes AS c ON c.id = st.class_id
      WHERE st.id = v_pair.student_id
        AND st.school_id = v_pair.school_id
      LIMIT 1;

      v_message := coalesce(v_student_name, 'Your student')
        || CASE WHEN v_class_name IS NOT NULL THEN ' (' || v_class_name || ')' ELSE '' END
        || ' has been marked Absent for ' || v_streak::text
        || ' consecutive attendance days (latest: ' || v_latest_date::text
        || '). Please contact the school or send an excuse message.';

      v_inserted := v_inserted + private.notify_student_linked_parents(
        v_pair.school_id,
        v_pair.student_id,
        'Urgent: ' || v_streak::text || ' Consecutive Absences',
        v_message,
        'attendance_absence_streak',
        NULL,
        'parent_absence_streak:' || v_pair.school_id::text || ':' || v_pair.student_id::text || ':' || v_latest_date::text
      );
    END IF;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.check_consecutive_absences_for_headers(uuid[])
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1B. Clear "Absent" vs "Present" Attendance Submission Notifications
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_attendance_header_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_date_label text;
  v_context_label text;
BEGIN
  IF coalesce(current_setting('thub.bulk_attendance_summary', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF lower(pg_catalog.btrim(coalesce(NEW.status, ''))) <> 'submitted' THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'UPDATE'
     OR lower(pg_catalog.btrim(coalesce(OLD.status, ''))) = 'submitted'
     OR lower(pg_catalog.btrim(coalesce(OLD.status, ''))) = lower(pg_catalog.btrim(coalesce(NEW.status, ''))) THEN
    RETURN NEW;
  END IF;

  v_date_label := coalesce(nullif(NEW.date::text, ''), CURRENT_DATE::text);

  SELECT nullif(pg_catalog.btrim(
    pg_catalog.concat_ws(
      ' · '::text,
      nullif(pg_catalog.btrim(c.name), ''),
      nullif(pg_catalog.btrim(s.name), '')
    )
  ), '')
  INTO v_context_label
  FROM (SELECT NEW.class_id, NEW.subject_id, NEW.school_id) AS ctx
  LEFT JOIN public.classes AS c
    ON c.id = ctx.class_id
   AND c.school_id = ctx.school_id
  LEFT JOIN public.subjects AS s
    ON s.id = ctx.subject_id
   AND s.school_id = ctx.school_id;

  PERFORM pg_catalog.set_config('thub.attendance_notification_header_id', NEW.id::text, true);

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    NEW.school_id,
    record.student_id,
    CASE
      WHEN lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent' THEN 'Absence Recorded'
      WHEN lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'present' THEN 'Attendance: Present'
      ELSE 'Attendance Recorded'
    END,
    CASE
      WHEN lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent' THEN
        'Marked Absent on ' || v_date_label
        || CASE WHEN v_context_label IS NOT NULL THEN ' (' || v_context_label || ')' ELSE '' END
        || '.'
      WHEN lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'present' THEN
        'Marked Present on ' || v_date_label
        || CASE WHEN v_context_label IS NOT NULL THEN ' (' || v_context_label || ')' ELSE '' END
        || '.'
      ELSE
        'Attendance (' || coalesce(nullif(pg_catalog.initcap(pg_catalog.btrim(record.status)), ''), 'Updated') || ') recorded on ' || v_date_label
        || CASE WHEN v_context_label IS NOT NULL THEN ' (' || v_context_label || ')' ELSE '' END
        || '.'
    END,
    CASE
      WHEN lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent' THEN 'attendance_absent'
      WHEN lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'present' THEN 'attendance_present'
      ELSE 'attendance'
    END,
    false
  FROM public.attendance_records AS record
  WHERE record.attendance_id = NEW.id
    AND record.school_id = NEW.school_id
    AND record.student_id IS NOT NULL;

  PERFORM private.check_consecutive_absences_for_headers(ARRAY[NEW.id]);

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_attendance_header_submitted()
  FROM PUBLIC, anon, authenticated;

-- Upgrade bulk_submit_attendance so parents receive explicit Absent vs Present
-- breakdowns and consecutive absence alerts are checked for bulk batches too.
CREATE OR REPLACE FUNCTION public.bulk_submit_attendance(p_attendance_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_school_id uuid;
  v_ids uuid[];
  v_updated_ids uuid[];
  v_updated_count integer;
  v_notified_count integer;
  v_parent_notified_count integer;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_active_user() THEN
    RAISE EXCEPTION 'An active signed-in account is required.';
  END IF;

  v_school_id := public.get_user_school_id();
  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'Your account is not linked to a school.';
  END IF;

  SELECT coalesce(pg_catalog.array_agg(DISTINCT requested_id), ARRAY[]::uuid[])
    INTO v_ids
  FROM unnest(coalesce(p_attendance_ids, ARRAY[]::uuid[])) AS requested(requested_id);

  IF pg_catalog.cardinality(v_ids) = 0 OR pg_catalog.cardinality(v_ids) > 500 THEN
    RAISE EXCEPTION 'Select between 1 and 500 attendance drafts.';
  END IF;

  IF (
    SELECT count(*)
    FROM public.attendance AS attendance
    WHERE attendance.id = ANY(v_ids)
      AND attendance.school_id = v_school_id
      AND (
        public.is_admin()
        OR public.is_super_admin()
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS profile
          WHERE profile.id = v_user_id
            AND profile.role = 'teacher'
            AND profile.school_id = v_school_id
            AND attendance.teacher_id = v_user_id
        )
      )
  ) <> pg_catalog.cardinality(v_ids) THEN
    RAISE EXCEPTION 'One or more attendance sessions are unavailable to your account.';
  END IF;

  PERFORM pg_catalog.set_config('thub.bulk_attendance_summary', 'true', true);

  WITH updated AS (
    UPDATE public.attendance AS attendance
    SET status = 'submitted'
    WHERE attendance.id = ANY(v_ids)
      AND attendance.school_id = v_school_id
      AND lower(pg_catalog.btrim(coalesce(attendance.status, ''))) = 'drafted'
      AND (
        public.is_admin()
        OR public.is_super_admin()
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS profile
          WHERE profile.id = v_user_id
            AND profile.role = 'teacher'
            AND profile.school_id = v_school_id
            AND attendance.teacher_id = v_user_id
        )
      )
    RETURNING attendance.id
  )
  SELECT pg_catalog.array_agg(updated.id) INTO v_updated_ids FROM updated;

  v_updated_count := coalesce(pg_catalog.cardinality(v_updated_ids), 0);
  IF v_updated_count = 0 THEN
    RAISE EXCEPTION 'No selected attendance drafts were available to submit.';
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    v_school_id,
    record.student_id,
    CASE
      WHEN count(*) FILTER (WHERE lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent') > 0
        THEN 'Absence Recorded'
      ELSE 'Attendance: Present'
    END,
    CASE
      WHEN count(*) FILTER (WHERE lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent') > 0
        THEN 'Your attendance was submitted across ' || count(DISTINCT record.attendance_id)::text
             || ' sessions: '
             || (count(*) FILTER (WHERE lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent'))::text
             || ' Absent, '
             || (count(*) FILTER (WHERE lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'present'))::text
             || ' Present.'
      ELSE 'Your attendance was recorded as Present across ' || count(DISTINCT record.attendance_id)::text || ' sessions.'
    END,
    'attendance_bulk_student_summary',
    false
  FROM public.attendance_records AS record
  WHERE record.attendance_id = ANY(v_updated_ids)
    AND record.school_id = v_school_id
    AND record.student_id IS NOT NULL
  GROUP BY record.student_id;

  GET DIAGNOSTICS v_notified_count = ROW_COUNT;

  WITH parent_stats AS (
    SELECT
      link.parent_user_id,
      count(DISTINCT record.student_id) AS student_count,
      count(DISTINCT record.attendance_id) AS session_count,
      min(coalesce(nullif(pg_catalog.btrim(stu_prof.full_name), ''), 'your student')) AS sample_student_name,
      count(*) FILTER (WHERE lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'absent') AS absent_count,
      count(*) FILTER (WHERE lower(pg_catalog.btrim(coalesce(record.status, ''))) = 'present') AS present_count
    FROM public.parent_student_links AS link
    JOIN public.attendance_records AS record
      ON record.student_id = link.student_id
     AND record.school_id = link.school_id
    LEFT JOIN public.profiles AS stu_prof
      ON stu_prof.id = record.student_id
    WHERE link.school_id = v_school_id
      AND lower(pg_catalog.btrim(coalesce(link.status, ''))) = 'active'
      AND link.parent_user_id IS NOT NULL
      AND record.attendance_id = ANY(v_updated_ids)
    GROUP BY link.parent_user_id
  )
  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    v_school_id,
    ps.parent_user_id,
    CASE
      WHEN ps.absent_count > 0 THEN 'Absence Notice'
      ELSE 'Attendance: Present'
    END,
    CASE
      WHEN ps.absent_count > 0 AND ps.student_count = 1
        THEN ps.sample_student_name || ' was marked Absent in ' || ps.absent_count::text
             || ' attendance record(s) across ' || ps.session_count::text
             || ' session(s) (' || ps.present_count::text || ' Present).'
      WHEN ps.absent_count > 0
        THEN ps.absent_count::text || ' absence(s) recorded across ' || ps.student_count::text
             || ' linked students (' || ps.session_count::text || ' sessions, '
             || ps.present_count::text || ' Present).'
      WHEN ps.student_count = 1
        THEN ps.sample_student_name || ' was marked Present across ' || ps.session_count::text || ' session(s).'
      ELSE 'All ' || ps.student_count::text || ' linked students were marked Present across '
           || ps.session_count::text || ' sessions.'
    END,
    CASE
      WHEN ps.absent_count > 0 THEN 'attendance_absent'
      ELSE 'attendance_present'
    END,
    false
  FROM parent_stats AS ps;

  GET DIAGNOSTICS v_parent_notified_count = ROW_COUNT;

  PERFORM private.check_consecutive_absences_for_headers(v_updated_ids);

  RETURN pg_catalog.jsonb_build_object(
    'updated_count', v_updated_count,
    'notified_student_count', v_notified_count,
    'notified_parent_count', v_parent_notified_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.bulk_submit_attendance(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_submit_attendance(uuid[]) TO authenticated;

-- ============================================================================
-- 4. Front Desk Student Early Pickup / Visitor Alert (`parent_front_desk_pickup`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_linked_parents_front_desk_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_school_name text;
  v_student_name text;
  v_visitor text;
  v_purpose text;
  v_message text;
BEGIN
  IF NEW.school_id IS NULL
     OR NEW.student_id IS NULL
     OR lower(pg_catalog.btrim(coalesce(NEW.status, ''))) <> 'checked_in' THEN
    RETURN NEW;
  END IF;

  SELECT nullif(pg_catalog.btrim(s.school_name), '')
  INTO v_school_name
  FROM public.schools AS s
  WHERE s.id = NEW.school_id
    AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active';

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(nullif(pg_catalog.btrim(p.full_name), ''), nullif(pg_catalog.btrim(st.student_id::text), ''), 'your student')
  INTO v_student_name
  FROM public.students AS st
  LEFT JOIN public.profiles AS p ON p.id = st.id
  WHERE st.id = NEW.student_id
    AND st.school_id = NEW.school_id
  LIMIT 1;

  v_visitor := coalesce(nullif(pg_catalog.btrim(coalesce(NEW.visitor_name, '')), ''), 'A visitor');
  v_purpose := nullif(pg_catalog.btrim(coalesce(NEW.visit_purpose, '')), '');

  v_message := v_visitor || ' checked in at ' || coalesce(v_school_name, 'the school')
    || ' Front Desk for ' || coalesce(v_student_name, 'your child')
    || CASE WHEN v_purpose IS NOT NULL THEN ' (' || v_purpose || ')' ELSE '' END
    || '. Contact the Front Desk immediately if this visit was unexpected.';

  PERFORM private.notify_student_linked_parents(
    NEW.school_id,
    NEW.student_id,
    'Front Desk Alert: Visitor for Your Child',
    v_message,
    'parent_front_desk_pickup',
    NEW.created_by,
    'parent_fd_pickup:' || NEW.id::text
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_linked_parents_front_desk_visit()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS front_desk_visits_notify_linked_parents ON public.front_desk_visits;
CREATE TRIGGER front_desk_visits_notify_linked_parents
  AFTER INSERT ON public.front_desk_visits
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_linked_parents_front_desk_visit();

-- ============================================================================
-- 2 & 3 Scheduled Processor:
--   - Library Book Due Tomorrow / Due Today / Overdue (`library_due_alert`)
--   - Automated Scheduled Fee Due Reminder (`parent_fee_due_reminder`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_parent_urgency_notifications()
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
  v_title text;
  v_message text;
  v_fee record;
  v_days_until_term_end integer;
  v_amt_label text;
  v_month_bucket text := pg_catalog.to_char(CURRENT_DATE::timestamptz, 'YYYY-MM'::text);
BEGIN
  -- A. Library Book Due Tomorrow / Due Today / Overdue Alert (`library_due_alert`)
  FOR v_lib IN
    SELECT
      bb.id AS borrowing_id,
      coalesce(bb.school_id, stu_prof.school_id) AS school_id,
      bb.borrower_id AS student_id,
      bb.due_date::date AS due_day,
      coalesce(nullif(pg_catalog.btrim(b.title), ''), 'Library Book') AS book_title,
      coalesce(nullif(pg_catalog.btrim(stu_prof.full_name), ''), nullif(pg_catalog.btrim(st.student_id::text), ''), 'Your student') AS student_name
    FROM public.book_borrowings AS bb
    JOIN public.students AS st
      ON st.id = bb.borrower_id
    LEFT JOIN public.profiles AS stu_prof
      ON stu_prof.id = bb.borrower_id
    JOIN public.schools AS s
      ON s.id = coalesce(bb.school_id, stu_prof.school_id)
     AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
    LEFT JOIN public.books AS b
      ON b.id = bb.book_id
    WHERE lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed'
      AND bb.due_date IS NOT NULL
      AND bb.due_date::date <= (CURRENT_DATE + 1)
      AND coalesce(stu_prof.is_archived, false) = false
  LOOP
    IF v_lib.due_day = (CURRENT_DATE + 1) THEN
      v_bucket := 'due_tomorrow';
      v_title := 'Library Book Due Tomorrow';
      v_message := '"' || v_lib.book_title || '" checked out by ' || v_lib.student_name
        || ' is due tomorrow (' || v_lib.due_day::text || '). Please return it on time.';
    ELSIF v_lib.due_day = CURRENT_DATE THEN
      v_bucket := 'due_today';
      v_title := 'Library Book Due Today';
      v_message := '"' || v_lib.book_title || '" checked out by ' || v_lib.student_name
        || ' is due today (' || v_lib.due_day::text || '). Please return it today.';
    ELSE
      v_overdue_days := (CURRENT_DATE - v_lib.due_day);
      v_bucket := 'overdue_' || CASE
        WHEN v_overdue_days >= 14 THEN '14d'
        WHEN v_overdue_days >= 7 THEN '7d'
        WHEN v_overdue_days >= 3 THEN '3d'
        ELSE '1d'
      END;
      v_title := 'Overdue Library Book Alert';
      v_message := '"' || v_lib.book_title || '" borrowed by ' || v_lib.student_name
        || ' is ' || v_overdue_days::text || ' day' || CASE WHEN v_overdue_days = 1 THEN '' ELSE 's' END
        || ' overdue (was due ' || v_lib.due_day::text || '). Return it to avoid late fines or term holds.';
    END IF;

    v_total_inserted := v_total_inserted + private.notify_student_linked_parents(
      v_lib.school_id,
      v_lib.student_id,
      v_title,
      v_message,
      'library_due_alert',
      NULL,
      'parent_lib_due:' || v_lib.borrowing_id::text || ':' || v_bucket
    );
  END LOOP;

  -- B. Automated Scheduled Fee Due Reminder (`parent_fee_due_reminder`)
  -- Triggers 0-5 days before term_end_date OR past term end / 25+ days unpaid billing cycle.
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
      coalesce(nullif(pg_catalog.btrim(stu_prof.full_name), ''), nullif(pg_catalog.btrim(st.student_id::text), ''), 'Your student') AS student_name
    FROM public.student_fees AS sf
    JOIN public.schools AS s
      ON s.id = sf.school_id
     AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
    JOIN public.students AS st
      ON st.id = sf.student_id
    LEFT JOIN public.profiles AS stu_prof
      ON stu_prof.id = sf.student_id
    LEFT JOIN public.terms AS t
      ON t.id = sf.term_id
    LEFT JOIN public.academic_years AS ay
      ON ay.id = sf.academic_year_id
    LEFT JOIN public.fee_structures AS fs
      ON fs.id = sf.fee_structure_id
    WHERE lower(pg_catalog.btrim(coalesce(sf.status::text, ''))) IN ('unpaid', 'partial')
      AND coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0)) > 0
      AND coalesce(stu_prof.is_archived, false) = false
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
      AND (
        (nullif(t.end_date::text, '') IS NOT NULL AND nullif(t.end_date::text, '')::date <= (CURRENT_DATE + 5))
        OR sf.created_at <= now() - interval '25 days'
      )
  LOOP
    v_amt_label := private.format_parent_money(v_fee.owed_balance, v_fee.currency_code);

    IF v_fee.term_end_date IS NOT NULL
       AND (v_fee.term_end_date - CURRENT_DATE) BETWEEN 0 AND 5 THEN
      v_days_until_term_end := (v_fee.term_end_date - CURRENT_DATE);
      v_bucket := 'term_end_5d';
      v_title := CASE
        WHEN v_days_until_term_end = 0 THEN 'Fee Balance Due Today'
        ELSE 'Fee Balance Due in ' || v_days_until_term_end::text || ' Day'
             || CASE WHEN v_days_until_term_end = 1 THEN '' ELSE 's' END
      END;
      v_message := v_fee.student_name || ' has an outstanding fee balance of ' || v_amt_label
        || CASE WHEN v_fee.term_name IS NOT NULL THEN ' for ' || v_fee.term_name ELSE '' END
        || CASE WHEN v_fee.year_label IS NOT NULL THEN ' (' || v_fee.year_label || ')' ELSE '' END
        || ', due before term closes on ' || v_fee.term_end_date::text || '.';
    ELSE
      v_bucket := 'cycle_' || v_month_bucket;
      v_title := 'Scheduled Fee Payment Reminder';
      v_message := 'Reminder: ' || v_fee.student_name || ' has an outstanding fee balance of '
        || v_amt_label
        || CASE WHEN v_fee.term_name IS NOT NULL THEN ' for ' || v_fee.term_name ELSE '' END
        || CASE WHEN v_fee.year_label IS NOT NULL THEN ' (' || v_fee.year_label || ')' ELSE '' END
        || '. Please settle or contact the school finance office.';
    END IF;

    v_total_inserted := v_total_inserted + private.notify_student_linked_parents(
      v_fee.school_id,
      v_fee.student_id,
      v_title,
      v_message,
      'parent_fee_due_reminder',
      NULL,
      'parent_fee_due:' || v_fee.fee_id::text || ':' || v_bucket
    );
  END LOOP;

  RETURN v_total_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_parent_urgency_notifications()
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
      WHERE j.jobname = 'notify-parent-urgency-alerts'
    LOOP
      PERFORM cron.unschedule(v_job_id);
    END LOOP;

    PERFORM cron.schedule(
      'notify-parent-urgency-alerts',
      '*/15 * * * *',
      'SELECT private.process_parent_urgency_notifications();'
    );
  END IF;
END
$cron$;

-- Prevent spoofed client inserts for Parent urgency & safety notification types.
DROP POLICY IF EXISTS "Only database events create parent urgency notices"
  ON public.notifications;
CREATE POLICY "Only database events create parent urgency notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'attendance_absent',
      'attendance_present',
      'attendance_absence_streak',
      'library_due_alert',
      'parent_fee_due_reminder',
      'parent_front_desk_pickup'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
