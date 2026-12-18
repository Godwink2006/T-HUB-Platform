-- Add same-school administrator access to draft attendance updates.
-- Keep the existing teacher policies; permissive policies combine with OR.

DROP POLICY IF EXISTS "Attendance admins update sessions in their school"
  ON public.attendance;
CREATE POLICY "Attendance admins update sessions in their school"
  ON public.attendance
  FOR UPDATE
  TO authenticated
  USING (
    public.is_active_user()
    AND school_id = public.get_user_school_id()
    AND public.is_admin()
  )
  WITH CHECK (
    public.is_active_user()
    AND school_id = public.get_user_school_id()
    AND public.is_admin()
  );

DROP POLICY IF EXISTS "Attendance admins update records in their school"
  ON public.attendance_records;
CREATE POLICY "Attendance admins update records in their school"
  ON public.attendance_records
  FOR UPDATE
  TO authenticated
  USING (
    public.is_active_user()
    AND school_id = public.get_user_school_id()
    AND public.is_admin()
    AND EXISTS (
      SELECT 1
      FROM public.attendance AS attendance
      JOIN public.students AS student
        ON student.id = attendance_records.student_id
      WHERE attendance.id = attendance_records.attendance_id
        AND attendance.school_id = attendance_records.school_id
        AND student.school_id = attendance_records.school_id
        AND student.class_id = attendance.class_id
    )
  )
  WITH CHECK (
    public.is_active_user()
    AND school_id = public.get_user_school_id()
    AND public.is_admin()
    AND EXISTS (
      SELECT 1
      FROM public.attendance AS attendance
      JOIN public.students AS student
        ON student.id = attendance_records.student_id
      WHERE attendance.id = attendance_records.attendance_id
        AND attendance.school_id = attendance_records.school_id
        AND student.school_id = attendance_records.school_id
        AND student.class_id = attendance.class_id
    )
  );

-- Surgical edit in the existing public.update_attendance_records function:
-- Find its initial SELECT ... FROM public.attendance ... WHERE clause.
-- Keep:   AND id = p_attendance_id
-- Keep:   AND school_id = p_school_id
-- Replace only: AND teacher_id = p_teacher_id
-- With:
--   AND p_teacher_id = (SELECT auth.uid())
--   AND (
--     public.is_super_admin()
--     OR (
--       p_school_id = public.get_user_school_id()
--       AND (
--         public.is_admin()
--         OR attendance.teacher_id = (SELECT auth.uid())
--       )
--     )
--   )
-- Leave the remainder of the function unchanged. Keep its draft lock and
-- student-record update loop as they are.
