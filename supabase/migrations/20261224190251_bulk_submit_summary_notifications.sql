CREATE OR REPLACE FUNCTION private.notify_attendance_header_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_title text;
BEGIN
  IF coalesce(current_setting('thub.bulk_attendance_summary', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF lower(btrim(coalesce(NEW.status, ''))) <> 'submitted' THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'UPDATE'
    OR lower(btrim(coalesce(OLD.status, ''))) = 'submitted'
    OR lower(btrim(coalesce(OLD.status, ''))) = lower(btrim(coalesce(NEW.status, ''))) THEN
    RETURN NEW;
  END IF;

  v_title := 'Attendance Recorded';
  PERFORM pg_catalog.set_config('thub.attendance_notification_header_id', NEW.id::text, true);

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    NEW.school_id,
    record.student_id,
    v_title,
    'Your attendance has been recorded.',
    'attendance',
    false
  FROM public.attendance_records AS record
  WHERE record.attendance_id = NEW.id
    AND record.school_id = NEW.school_id
    AND record.student_id IS NOT NULL;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_grade_header_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_context_label text;
BEGIN
  IF coalesce(current_setting('thub.bulk_grade_summary', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF lower(btrim(coalesce(NEW.status, ''))) <> 'submitted' THEN
    RETURN NEW;
  END IF;

  IF TG_OP <> 'UPDATE'
    OR lower(btrim(coalesce(OLD.status, ''))) = 'submitted'
    OR lower(btrim(coalesce(OLD.status, ''))) = lower(btrim(coalesce(NEW.status, ''))) THEN
    RETURN NEW;
  END IF;

  SELECT concat_ws(
    ' ',
    nullif(btrim(subject.name), ''),
    CASE
      WHEN nullif(btrim(category.name), '') IS NOT NULL
        THEN '(' || btrim(category.name) || ')'
      ELSE NULL
    END
  )
    INTO v_context_label
  FROM (SELECT NEW.subject_id, NEW.category_id) AS grade_context
  LEFT JOIN public.subjects AS subject
    ON subject.id = grade_context.subject_id
   AND subject.school_id = NEW.school_id
  LEFT JOIN public.assessment_categories AS category
    ON category.id = grade_context.category_id
   AND category.school_id = NEW.school_id;

  v_context_label := nullif(btrim(coalesce(v_context_label, '')), '');
  PERFORM pg_catalog.set_config('thub.grade_notification_header_id', NEW.id::text, true);

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    NEW.school_id,
    record.student_id,
    'New Grade Posted',
    CASE WHEN v_context_label IS NULL
      THEN 'A new grade has been posted.'
      ELSE 'A new grade for ' || v_context_label || ' has been posted.'
    END,
    'academic',
    false
  FROM public.grade_records AS record
  WHERE record.grade_id = NEW.id
    AND record.student_id IS NOT NULL;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bulk_submit_attendance(p_attendance_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  SELECT coalesce(array_agg(DISTINCT requested_id), ARRAY[]::uuid[])
    INTO v_ids
  FROM unnest(coalesce(p_attendance_ids, ARRAY[]::uuid[])) AS requested(requested_id);

  IF cardinality(v_ids) = 0 OR cardinality(v_ids) > 500 THEN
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
  ) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'One or more attendance sessions are unavailable to your account.';
  END IF;

  PERFORM pg_catalog.set_config('thub.bulk_attendance_summary', 'true', true);

  WITH updated AS (
    UPDATE public.attendance AS attendance
    SET status = 'submitted'
    WHERE attendance.id = ANY(v_ids)
      AND attendance.school_id = v_school_id
      AND lower(btrim(coalesce(attendance.status, ''))) = 'drafted'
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
  SELECT array_agg(updated.id) INTO v_updated_ids FROM updated;

  v_updated_count := coalesce(cardinality(v_updated_ids), 0);
  IF v_updated_count = 0 THEN
    RAISE EXCEPTION 'No selected attendance drafts were available to submit.';
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    v_school_id,
    record.student_id,
    'Attendance Submitted',
    'Your attendance was submitted across ' || count(DISTINCT record.attendance_id)::text || ' sessions.',
    'attendance_bulk_student_summary',
    false
  FROM public.attendance_records AS record
  WHERE record.attendance_id = ANY(v_updated_ids)
    AND record.school_id = v_school_id
    AND record.student_id IS NOT NULL
  GROUP BY record.student_id;

  GET DIAGNOSTICS v_notified_count = ROW_COUNT;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    v_school_id,
    link.parent_user_id,
    'Attendance Submitted',
    'Attendance was submitted for ' || count(DISTINCT record.student_id)::text ||
      ' linked students across ' || count(DISTINCT record.attendance_id)::text || ' sessions.',
    'attendance',
    false
  FROM public.parent_student_links AS link
  JOIN public.attendance_records AS record
    ON record.student_id = link.student_id
   AND record.school_id = link.school_id
  WHERE link.school_id = v_school_id
    AND lower(btrim(coalesce(link.status, ''))) = 'active'
    AND link.parent_user_id IS NOT NULL
    AND record.attendance_id = ANY(v_updated_ids)
  GROUP BY link.parent_user_id;

  GET DIAGNOSTICS v_parent_notified_count = ROW_COUNT;
  RETURN pg_catalog.jsonb_build_object(
    'updated_count', v_updated_count,
    'notified_student_count', v_notified_count,
    'notified_parent_count', v_parent_notified_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.bulk_submit_grades(p_grade_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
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

  SELECT coalesce(array_agg(DISTINCT requested_id), ARRAY[]::uuid[])
    INTO v_ids
  FROM unnest(coalesce(p_grade_ids, ARRAY[]::uuid[])) AS requested(requested_id);

  IF cardinality(v_ids) = 0 OR cardinality(v_ids) > 500 THEN
    RAISE EXCEPTION 'Select between 1 and 500 grade drafts.';
  END IF;

  IF (
    SELECT count(*)
    FROM public.grades AS grade
    WHERE grade.id = ANY(v_ids)
      AND grade.school_id = v_school_id
      AND (
        public.is_admin()
        OR public.is_super_admin()
        OR grade.created_by = v_user_id
      )
  ) <> cardinality(v_ids) THEN
    RAISE EXCEPTION 'One or more grade records are unavailable to your account.';
  END IF;

  PERFORM pg_catalog.set_config('thub.bulk_grade_summary', 'true', true);

  WITH updated AS (
    UPDATE public.grades AS grade
    SET status = 'submitted'
    WHERE grade.id = ANY(v_ids)
      AND grade.school_id = v_school_id
      AND lower(btrim(coalesce(grade.status, ''))) = 'drafted'
      AND (
        public.is_admin()
        OR public.is_super_admin()
        OR grade.created_by = v_user_id
      )
    RETURNING grade.id
  )
  SELECT array_agg(updated.id) INTO v_updated_ids FROM updated;

  v_updated_count := coalesce(cardinality(v_updated_ids), 0);
  IF v_updated_count = 0 THEN
    RAISE EXCEPTION 'No selected grade drafts were available to submit.';
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    v_school_id,
    record.student_id,
    'Grades Submitted',
    'Your grade records were submitted across ' || count(DISTINCT record.grade_id)::text || ' assessments.',
    'academic_bulk_student_summary',
    false
  FROM public.grade_records AS record
  WHERE record.grade_id = ANY(v_updated_ids)
    AND record.student_id IS NOT NULL
  GROUP BY record.student_id;

  GET DIAGNOSTICS v_notified_count = ROW_COUNT;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    v_school_id,
    link.parent_user_id,
    'Grades Submitted',
    'Grade records were submitted for ' || count(DISTINCT record.student_id)::text ||
      ' linked students across ' || count(DISTINCT record.grade_id)::text || ' assessments.',
    'academic',
    false
  FROM public.parent_student_links AS link
  JOIN public.grade_records AS record
    ON record.student_id = link.student_id
   AND record.school_id = link.school_id
  WHERE link.school_id = v_school_id
    AND lower(btrim(coalesce(link.status, ''))) = 'active'
    AND link.parent_user_id IS NOT NULL
    AND record.grade_id = ANY(v_updated_ids)
  GROUP BY link.parent_user_id;

  GET DIAGNOSTICS v_parent_notified_count = ROW_COUNT;
  RETURN pg_catalog.jsonb_build_object(
    'updated_count', v_updated_count,
    'notified_student_count', v_notified_count,
    'notified_parent_count', v_parent_notified_count
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.bulk_submit_attendance(uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.bulk_submit_grades(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bulk_submit_attendance(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_submit_grades(uuid[]) TO authenticated;
