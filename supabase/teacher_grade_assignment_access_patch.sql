-- Allow teachers to read grade sessions and records for their class/subject
-- assignments from the grade's academic year, including historical grades
-- entered by an administrator. Assignment status does not expire history.
-- Existing UPDATE policies remain unchanged, so this patch adds read access only.

CREATE OR REPLACE FUNCTION private.teacher_has_assigned_grade(
  p_grade_id uuid,
  p_school_id uuid,
  p_teacher_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT (SELECT auth.uid()) IS NOT NULL
    AND p_teacher_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.grades AS grade
      JOIN public.teacher_assignments AS assignment
        ON assignment.school_id = grade.school_id
       AND assignment.class_id = grade.class_id
       AND assignment.academic_year_id = grade.academic_year_id
       AND (assignment.subject_id IS NULL OR assignment.subject_id = grade.subject_id)
      WHERE grade.id = p_grade_id
        AND grade.school_id = p_school_id
        AND assignment.teacher_id = p_teacher_id
    );
$function$;

REVOKE ALL ON FUNCTION private.teacher_has_assigned_grade(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.teacher_has_assigned_grade(uuid, uuid, uuid)
  TO authenticated;

DROP POLICY IF EXISTS "Teachers read assigned grade sessions"
  ON public.grades;
CREATE POLICY "Teachers read assigned grade sessions"
  ON public.grades
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.role = 'teacher'
        AND profile.school_id = grades.school_id
    )
    AND private.teacher_has_assigned_grade(
      grades.id,
      grades.school_id,
      (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS "Teachers read assigned grade records"
  ON public.grade_records;
CREATE POLICY "Teachers read assigned grade records"
  ON public.grade_records
  FOR SELECT
  TO authenticated
  USING (
    school_id = public.get_user_school_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS profile
      WHERE profile.id = (SELECT auth.uid())
        AND profile.role = 'teacher'
        AND profile.school_id = grade_records.school_id
    )
    AND private.teacher_has_assigned_grade(
      grade_id,
      school_id,
      (SELECT auth.uid())
    )
  );
