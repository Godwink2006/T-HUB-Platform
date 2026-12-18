-- Notifications for finance, attendance, and grades are created by database
-- events so they commit atomically with the action that caused them.
CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.notify_payment_recorded()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.student_id IS NULL OR NEW.school_id IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.school_id,
    NEW.student_id,
    'Fee Payment Recorded',
    'A fee payment has been recorded on your account.',
    'fees',
    false
  );

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_attendance_header_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_title text;
BEGIN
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

CREATE OR REPLACE FUNCTION private.notify_attendance_record_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_school_id uuid;
  v_workflow_status text;
  v_title text;
  v_notified_header_id text;
BEGIN
  SELECT attendance.school_id, attendance.status
    INTO v_school_id, v_workflow_status
  FROM public.attendance AS attendance
  WHERE attendance.id = NEW.attendance_id;

  IF v_school_id IS NULL
    OR NEW.school_id IS DISTINCT FROM v_school_id
    OR lower(btrim(coalesce(v_workflow_status, ''))) <> 'submitted'
    OR NEW.student_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS NOT DISTINCT FROM NEW.status THEN
    RETURN NEW;
  END IF;

  v_notified_header_id := current_setting(
    'thub.attendance_notification_header_id', true
  );
  IF v_notified_header_id = NEW.attendance_id::text THEN
    RETURN NEW;
  END IF;

  v_title := CASE WHEN TG_OP = 'INSERT'
    THEN 'Attendance Recorded'
    ELSE 'Attendance Updated'
  END;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    v_school_id,
    NEW.student_id,
    v_title,
    'Your attendance has been recorded as ' ||
      CASE lower(btrim(coalesce(NEW.status, '')))
        WHEN 'present' THEN 'Present.'
        WHEN 'absent' THEN 'Absent.'
        ELSE coalesce(NEW.status, 'updated') || '.'
      END,
    'attendance',
    false
  );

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

CREATE OR REPLACE FUNCTION private.notify_grade_record_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_school_id uuid;
  v_workflow_status text;
  v_subject_name text;
  v_category_name text;
  v_context_label text;
  v_notified_header_id text;
  v_title text;
  v_message text;
BEGIN
  SELECT grade.school_id, grade.status, subject.name, category.name
    INTO v_school_id, v_workflow_status, v_subject_name, v_category_name
  FROM public.grades AS grade
  LEFT JOIN public.subjects AS subject
    ON subject.id = grade.subject_id
   AND subject.school_id = grade.school_id
  LEFT JOIN public.assessment_categories AS category
    ON category.id = grade.category_id
   AND category.school_id = grade.school_id
  WHERE grade.id = NEW.grade_id;

  IF v_school_id IS NULL
    OR lower(btrim(coalesce(v_workflow_status, ''))) <> 'submitted'
    OR NEW.student_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.score IS NOT DISTINCT FROM NEW.score THEN
    RETURN NEW;
  END IF;

  v_notified_header_id := current_setting('thub.grade_notification_header_id', true);
  IF v_notified_header_id = NEW.grade_id::text THEN
    RETURN NEW;
  END IF;

  v_context_label := nullif(concat_ws(
    ' ',
    nullif(btrim(v_subject_name), ''),
    CASE
      WHEN nullif(btrim(v_category_name), '') IS NOT NULL
        THEN '(' || btrim(v_category_name) || ')'
      ELSE NULL
    END
  ), '');

  IF TG_OP = 'INSERT' THEN
    v_title := 'New Grade Posted';
    v_message := CASE WHEN v_context_label IS NULL
      THEN 'A new grade has been posted.'
      ELSE 'A new grade for ' || v_context_label || ' has been posted.'
    END;
  ELSE
    v_title := 'Grade Updated';
    v_message := CASE WHEN v_context_label IS NULL
      THEN 'Your grade has been updated.'
      ELSE 'Your grade for ' || v_context_label || ' has been updated.'
    END;
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    v_school_id, NEW.student_id, v_title, v_message, 'academic', false
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_payment_recorded() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_attendance_header_submitted() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_attendance_record_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_grade_header_submitted() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_grade_record_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS payment_transaction_notify_student
  ON public.payment_transactions;
CREATE TRIGGER payment_transaction_notify_student
  AFTER INSERT ON public.payment_transactions
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_payment_recorded();

DROP TRIGGER IF EXISTS attendance_notify_submitted_students
  ON public.attendance;
CREATE TRIGGER attendance_notify_submitted_students
  AFTER UPDATE OF status ON public.attendance
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_attendance_header_submitted();

DROP TRIGGER IF EXISTS attendance_record_notify_submitted_student
  ON public.attendance_records;
CREATE TRIGGER attendance_record_notify_submitted_student
  AFTER INSERT OR UPDATE OF status ON public.attendance_records
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_attendance_record_change();

DROP TRIGGER IF EXISTS grades_notify_submitted_students
  ON public.grades;
CREATE TRIGGER grades_notify_submitted_students
  AFTER UPDATE OF status ON public.grades
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_grade_header_submitted();

DROP TRIGGER IF EXISTS grade_record_notify_submitted_student
  ON public.grade_records;
CREATE TRIGGER grade_record_notify_submitted_student
  AFTER INSERT OR UPDATE OF score ON public.grade_records
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_grade_record_change();

-- Client inserts for these categories would bypass the database event checks.
-- Let the private trigger functions create them instead.
DROP POLICY IF EXISTS "Only database events create academic attendance and fee notices"
  ON public.notifications;
CREATE POLICY "Only database events create academic attendance and fee notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(btrim(coalesce(type, ''))) NOT IN (
      'academic', 'attendance', 'fee', 'fees', 'finance', 'financial'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );
