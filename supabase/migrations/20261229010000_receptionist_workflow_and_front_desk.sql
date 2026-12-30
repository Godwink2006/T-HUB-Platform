-- Receptionist Workflow & Front Desk Visitor Log
-- 1. Ensures public.front_desk_visits exists cleanly (compatible whether 20261228002441_front_desk_visits.sql ran or not)
-- 2. Adds private.front_desk_student_in_school() so receptionists can optionally tag a student on a visit
--    without exposing sensitive students.medical_notes rows directly
-- 3. Adds audit logging trigger on front_desk_visits and single clean PERMISSIVE policies
-- 4. Grants active receptionists read-only SELECT access to school timetables and timetable_lessons

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.front_desk_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id),
  visitor_name text NOT NULL CHECK (char_length(btrim(visitor_name)) BETWEEN 1 AND 150),
  visitor_phone text CHECK (char_length(visitor_phone) <= 40),
  visit_purpose text NOT NULL CHECK (char_length(btrim(visit_purpose)) BETWEEN 1 AND 500),
  host_profile_id uuid REFERENCES public.profiles(id),
  department text CHECK (char_length(department) <= 150),
  student_id uuid REFERENCES public.students(id),
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  checked_out_at timestamptz,
  status text NOT NULL DEFAULT 'checked_in' CHECK (status IN ('checked_in', 'checked_out')),
  notes text CHECK (char_length(notes) <= 2000),
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (status = 'checked_in' AND checked_out_at IS NULL)
    OR (status = 'checked_out' AND checked_out_at IS NOT NULL AND checked_out_at >= checked_in_at)
  )
);

CREATE INDEX IF NOT EXISTS front_desk_visits_school_time_idx
  ON public.front_desk_visits(school_id, checked_in_at DESC);
CREATE INDEX IF NOT EXISTS front_desk_visits_host_idx
  ON public.front_desk_visits(host_profile_id);
CREATE INDEX IF NOT EXISTS front_desk_visits_student_idx
  ON public.front_desk_visits(student_id);
CREATE INDEX IF NOT EXISTS front_desk_visits_creator_idx
  ON public.front_desk_visits(created_by);

CREATE OR REPLACE FUNCTION private.front_desk_student_in_school(
  p_student_id uuid,
  p_school_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
SET row_security TO 'off'
AS $function$
  SELECT (
    coalesce((SELECT auth.role()), '') = 'service_role'
    OR (SELECT public.is_super_admin())
    OR EXISTS (
      SELECT 1
      FROM public.profiles AS caller
      WHERE caller.id = (SELECT auth.uid())
        AND caller.school_id = p_school_id
        AND lower(btrim(coalesce(caller.status, ''))) = 'active'
        AND lower(btrim(coalesce(caller.role, ''))) IN ('admin', 'receptionist')
    )
  )
  AND EXISTS (
    SELECT 1
    FROM public.students AS s
    WHERE s.id = p_student_id
      AND s.school_id = p_school_id
  );
$function$;

GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON FUNCTION private.front_desk_student_in_school(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.front_desk_student_in_school(uuid, uuid)
  TO authenticated, service_role;

ALTER TABLE public.front_desk_visits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.front_desk_visits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.front_desk_visits TO authenticated;
GRANT UPDATE (checked_out_at, status) ON public.front_desk_visits TO authenticated;

DROP POLICY IF EXISTS "front_desk_read" ON public.front_desk_visits;
CREATE POLICY "front_desk_read"
  ON public.front_desk_visits
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_super_admin())
    OR (
      public.is_school_active(school_id)
      AND EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = front_desk_visits.school_id
          AND lower(btrim(coalesce(p.status, ''))) = 'active'
          AND lower(btrim(coalesce(p.role, ''))) IN ('admin', 'receptionist')
      )
    )
  );

DROP POLICY IF EXISTS "front_desk_insert" ON public.front_desk_visits;
CREATE POLICY "front_desk_insert"
  ON public.front_desk_visits
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.is_super_admin())
    OR (
      created_by = (SELECT auth.uid())
      AND status = 'checked_in'
      AND checked_out_at IS NULL
      AND public.is_school_active(school_id)
      AND EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = front_desk_visits.school_id
          AND lower(btrim(coalesce(p.status, ''))) = 'active'
          AND lower(btrim(coalesce(p.role, ''))) IN ('admin', 'receptionist')
      )
      AND (
        host_profile_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS h
          WHERE h.id = host_profile_id
            AND h.school_id = front_desk_visits.school_id
        )
      )
      AND (
        student_id IS NULL
        OR private.front_desk_student_in_school(student_id, front_desk_visits.school_id)
      )
    )
  );

DROP POLICY IF EXISTS "front_desk_checkout" ON public.front_desk_visits;
CREATE POLICY "front_desk_checkout"
  ON public.front_desk_visits
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.is_super_admin())
    OR (
      status = 'checked_in'
      AND public.is_school_active(school_id)
      AND EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = front_desk_visits.school_id
          AND lower(btrim(coalesce(p.status, ''))) = 'active'
          AND lower(btrim(coalesce(p.role, ''))) IN ('admin', 'receptionist')
      )
    )
  )
  WITH CHECK (
    (SELECT public.is_super_admin())
    OR (
      status = 'checked_out'
      AND checked_out_at IS NOT NULL
      AND public.is_school_active(school_id)
      AND EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = front_desk_visits.school_id
          AND lower(btrim(coalesce(p.status, ''))) = 'active'
          AND lower(btrim(coalesce(p.role, ''))) IN ('admin', 'receptionist')
      )
    )
  );

DROP POLICY IF EXISTS "front_desk_delete" ON public.front_desk_visits;
CREATE POLICY "front_desk_delete"
  ON public.front_desk_visits
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((SELECT public.is_super_admin()));

DROP TRIGGER IF EXISTS audit_log_front_desk_visits ON public.front_desk_visits;
CREATE TRIGGER audit_log_front_desk_visits
  AFTER INSERT OR DELETE OR UPDATE ON public.front_desk_visits
  FOR EACH ROW
  EXECUTE FUNCTION private.log_audit_change('Front Desk');

-- Read-only Timetable & Timetable Lessons access for Receptionists (single SELECT policy per table)
DROP POLICY IF EXISTS "timetables_select_authenticated" ON public.timetables;
CREATE POLICY "timetables_select_authenticated"
  ON public.timetables
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_super_admin())
    OR (
      EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = timetables.school_id
      )
      AND (
        EXISTS (
          SELECT 1
          FROM public.profiles AS p
          WHERE p.id = (SELECT auth.uid())
            AND p.school_id = timetables.school_id
            AND p.role = ANY (ARRAY['admin'::text, 'receptionist'::text])
        )
        OR EXISTS (
          SELECT 1
          FROM public.students AS s
          WHERE s.id = (SELECT auth.uid())
            AND s.class_id = timetables.class_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.teacher_assignments AS ta
          WHERE ta.teacher_id = (SELECT auth.uid())
            AND ta.class_id = timetables.class_id
        )
      )
    )
    OR (SELECT private.can_read_current_timetable(timetables.id, timetables.school_id))
    OR (SELECT private.parent_portal_can_read_timetable(timetables.id, timetables.school_id))
  );

DROP POLICY IF EXISTS "timetable_lessons_select_authenticated" ON public.timetable_lessons;
CREATE POLICY "timetable_lessons_select_authenticated"
  ON public.timetable_lessons
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_super_admin())
    OR (
      EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = timetable_lessons.school_id
      )
      AND (
        EXISTS (
          SELECT 1
          FROM public.profiles AS p
          WHERE p.id = (SELECT auth.uid())
            AND p.school_id = timetable_lessons.school_id
            AND p.role = ANY (ARRAY['admin'::text, 'receptionist'::text])
        )
        OR teacher_id = (SELECT auth.uid())
        OR EXISTS (
          SELECT 1
          FROM public.timetables AS t
          JOIN public.students AS s ON s.class_id = t.class_id
          WHERE t.id = timetable_lessons.timetable_id
            AND s.id = (SELECT auth.uid())
        )
        OR EXISTS (
          SELECT 1
          FROM public.timetables AS t
          JOIN public.teacher_assignments AS ta ON ta.class_id = t.class_id
          WHERE t.id = timetable_lessons.timetable_id
            AND ta.teacher_id = (SELECT auth.uid())
        )
      )
    )
    OR (SELECT private.can_read_current_timetable(timetable_lessons.timetable_id, timetable_lessons.school_id))
    OR (SELECT private.parent_portal_can_read_timetable(timetable_lessons.timetable_id, timetable_lessons.school_id))
  );

COMMIT;
