-- Enforce two-way isolation between live T-HUB grades/attendance and saved
-- historical academic records so live writes (drafted or submitted) cannot be
-- created or updated where historical records already exist for the same scope.

CREATE SCHEMA IF NOT EXISTS private;

CREATE INDEX IF NOT EXISTS historical_subject_results_live_guard_idx
  ON public.historical_subject_results (school_id, student_id, academic_year_id, term_id, subject_id);

CREATE OR REPLACE FUNCTION private.ensure_no_historical_grade_overlap(
  p_school_id uuid,
  p_academic_year_id uuid,
  p_term_id uuid,
  p_assessment_id uuid,
  p_subject_id uuid,
  p_student_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_assessment_name text;
  v_subject_name text;
  v_student_name text;
BEGIN
  IF p_school_id IS NULL
     OR p_academic_year_id IS NULL
     OR p_term_id IS NULL
     OR p_assessment_id IS NULL
     OR p_subject_id IS NULL
     OR p_student_id IS NULL THEN
    RETURN;
  END IF;

  SELECT nullif(btrim(assessment.name), '')
    INTO v_assessment_name
  FROM public.assessments AS assessment
  WHERE assessment.id = p_assessment_id;

  IF EXISTS (
    SELECT 1
    FROM public.historical_subject_results AS hsr
    LEFT JOIN public.assessments AS hist_assessment
      ON hist_assessment.id = hsr.assessment_id
    WHERE hsr.school_id = p_school_id
      AND hsr.student_id = p_student_id
      AND hsr.academic_year_id = p_academic_year_id
      AND hsr.term_id = p_term_id
      AND hsr.subject_id = p_subject_id
      AND (
        hsr.assessment_id = p_assessment_id
        OR (
          v_assessment_name IS NOT NULL
          AND lower(btrim(coalesce(hist_assessment.name, ''))) = lower(v_assessment_name)
        )
      )
  ) THEN
    SELECT nullif(btrim(subject.name), '')
      INTO v_subject_name
    FROM public.subjects AS subject
    WHERE subject.id = p_subject_id
      AND subject.school_id = p_school_id;

    SELECT coalesce(nullif(btrim(profile.full_name), ''), student.student_id, 'this student')
      INTO v_student_name
    FROM public.students AS student
    LEFT JOIN public.profiles AS profile
      ON profile.id = student.id
    WHERE student.id = p_student_id
      AND student.school_id = p_school_id;

    RAISE EXCEPTION 'Blocked: historical % grades are already recorded for % in %. Remove or clear the historical record in Student Report Cards before saving live grades.',
      coalesce(v_subject_name, 'subject'),
      coalesce(v_student_name, 'this student'),
      coalesce(v_assessment_name, 'this assessment period')
      USING ERRCODE = '23514';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION private.ensure_no_historical_attendance_overlap(
  p_school_id uuid,
  p_academic_year_id uuid,
  p_term_id uuid,
  p_assessment_id uuid,
  p_student_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_assessment_name text;
  v_student_name text;
BEGIN
  IF p_school_id IS NULL
     OR p_academic_year_id IS NULL
     OR p_term_id IS NULL
     OR p_assessment_id IS NULL
     OR p_student_id IS NULL THEN
    RETURN;
  END IF;

  SELECT nullif(btrim(assessment.name), '')
    INTO v_assessment_name
  FROM public.assessments AS assessment
  WHERE assessment.id = p_assessment_id;

  IF EXISTS (
    SELECT 1
    FROM public.historical_academic_summaries AS summary
    LEFT JOIN public.assessments AS hist_assessment
      ON hist_assessment.id = summary.assessment_id
    WHERE summary.school_id = p_school_id
      AND summary.student_id = p_student_id
      AND summary.academic_year_id = p_academic_year_id
      AND summary.term_id = p_term_id
      AND (summary.present_count > 0 OR summary.absent_count > 0)
      AND (
        summary.assessment_id = p_assessment_id
        OR (
          v_assessment_name IS NOT NULL
          AND lower(btrim(coalesce(hist_assessment.name, ''))) = lower(v_assessment_name)
        )
      )
  ) THEN
    SELECT coalesce(nullif(btrim(profile.full_name), ''), student.student_id, 'this student')
      INTO v_student_name
    FROM public.students AS student
    LEFT JOIN public.profiles AS profile
      ON profile.id = student.id
    WHERE student.id = p_student_id
      AND student.school_id = p_school_id;

    RAISE EXCEPTION 'Blocked: historical attendance is already recorded for % in %. Remove or clear the historical attendance total in Student Report Cards before saving live attendance.',
      coalesce(v_student_name, 'this student'),
      coalesce(v_assessment_name, 'this assessment period')
      USING ERRCODE = '23514';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION private.tr_block_live_grade_record_historical_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_grade public.grades%ROWTYPE;
BEGIN
  SELECT *
    INTO v_grade
  FROM public.grades AS grade
  WHERE grade.id = NEW.grade_id;

  IF FOUND THEN
    PERFORM private.ensure_no_historical_grade_overlap(
      coalesce(NEW.school_id, v_grade.school_id),
      v_grade.academic_year_id,
      v_grade.term_id,
      v_grade.assessment_id,
      v_grade.subject_id,
      NEW.student_id
    );
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.tr_block_live_grade_session_historical_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_record record;
BEGIN
  FOR v_record IN
    SELECT gr.student_id, gr.school_id
    FROM public.grade_records AS gr
    WHERE gr.grade_id = NEW.id
  LOOP
    PERFORM private.ensure_no_historical_grade_overlap(
      coalesce(v_record.school_id, NEW.school_id),
      NEW.academic_year_id,
      NEW.term_id,
      NEW.assessment_id,
      NEW.subject_id,
      v_record.student_id
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.tr_block_live_attendance_record_historical_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_attendance public.attendance%ROWTYPE;
BEGIN
  SELECT *
    INTO v_attendance
  FROM public.attendance AS att
  WHERE att.id = NEW.attendance_id;

  IF FOUND THEN
    PERFORM private.ensure_no_historical_attendance_overlap(
      coalesce(NEW.school_id, v_attendance.school_id),
      v_attendance.academic_year_id,
      v_attendance.term_id,
      v_attendance.assessment_id,
      NEW.student_id
    );
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.tr_block_live_attendance_session_historical_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_record record;
BEGIN
  FOR v_record IN
    SELECT ar.student_id, ar.school_id
    FROM public.attendance_records AS ar
    WHERE ar.attendance_id = NEW.id
  LOOP
    PERFORM private.ensure_no_historical_attendance_overlap(
      coalesce(v_record.school_id, NEW.school_id),
      NEW.academic_year_id,
      NEW.term_id,
      NEW.assessment_id,
      v_record.student_id
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.ensure_no_historical_grade_overlap(uuid, uuid, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.ensure_no_historical_attendance_overlap(uuid, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.tr_block_live_grade_record_historical_overlap()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.tr_block_live_grade_session_historical_overlap()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.tr_block_live_attendance_record_historical_overlap()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.tr_block_live_attendance_session_historical_overlap()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS block_live_grade_record_historical_overlap
  ON public.grade_records;
CREATE TRIGGER block_live_grade_record_historical_overlap
  BEFORE INSERT OR UPDATE ON public.grade_records
  FOR EACH ROW
  EXECUTE FUNCTION private.tr_block_live_grade_record_historical_overlap();

DROP TRIGGER IF EXISTS block_live_grade_session_historical_overlap
  ON public.grades;
CREATE TRIGGER block_live_grade_session_historical_overlap
  BEFORE UPDATE OF school_id, academic_year_id, term_id, assessment_id, subject_id, status
  ON public.grades
  FOR EACH ROW
  EXECUTE FUNCTION private.tr_block_live_grade_session_historical_overlap();

DROP TRIGGER IF EXISTS block_live_attendance_record_historical_overlap
  ON public.attendance_records;
CREATE TRIGGER block_live_attendance_record_historical_overlap
  BEFORE INSERT OR UPDATE ON public.attendance_records
  FOR EACH ROW
  EXECUTE FUNCTION private.tr_block_live_attendance_record_historical_overlap();

DROP TRIGGER IF EXISTS block_live_attendance_session_historical_overlap
  ON public.attendance;
CREATE TRIGGER block_live_attendance_session_historical_overlap
  BEFORE UPDATE OF school_id, academic_year_id, term_id, assessment_id, status
  ON public.attendance
  FOR EACH ROW
  EXECUTE FUNCTION private.tr_block_live_attendance_session_historical_overlap();
