-- Enforce explicit subscription plans immediately (even during a new school's
-- initial trial window), read default_trial_days/grace_period_days from
-- cp_platform_settings, fix active 'trial' plan resolution after day 30,
-- require 'standard' access inside parent_portal_can_view_context and
-- student_timetable_teacher_names, and add AS RESTRICTIVE parent_portal_standard_*
-- guards across Parent Portal tables.

BEGIN;

-- 1. Fix public.check_school_access so explicit 'basic'/'standard'/'premium'
--    plans apply immediately instead of being overridden by schools.created_at.
CREATE OR REPLACE FUNCTION public.check_school_access(
  target_school_id uuid,
  required_tier text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  caller_role text := coalesce((SELECT auth.role()), '');
  caller_uid uuid := (SELECT auth.uid());
  caller_school_id uuid;
  caller_profile_role text;
  caller_status text;
  v_required_tier text := lower(pg_catalog.btrim(coalesce(required_tier, '')));
  school_created timestamptz;
  v_trial_days integer := 30;
  v_grace_days integer := 0;
  v_auto_deactivate boolean := true;
  active_plan text;
  active_end_date timestamptz;
  has_any_subscription boolean := false;
BEGIN
  IF caller_role <> 'service_role' THEN
    IF caller_uid IS NULL THEN
      RETURN FALSE;
    END IF;

    IF NOT public.is_super_admin() THEN
      SELECT
        p.school_id,
        lower(pg_catalog.btrim(coalesce(p.role::text, ''))),
        lower(pg_catalog.btrim(coalesce(p.status::text, '')))
      INTO caller_school_id, caller_profile_role, caller_status
      FROM public.profiles AS p
      WHERE p.id = caller_uid;

      IF NOT FOUND OR caller_status <> 'active' THEN
        RETURN FALSE;
      END IF;

      IF caller_profile_role = 'parent' THEN
        IF NOT EXISTS (
          SELECT 1
          FROM public.parent_student_links AS psl
          WHERE psl.parent_user_id = caller_uid
            AND psl.school_id = target_school_id
            AND lower(pg_catalog.btrim(coalesce(psl.status::text, ''))) = 'active'
        ) THEN
          RETURN FALSE;
        END IF;
      ELSIF target_school_id IS DISTINCT FROM caller_school_id THEN
        RETURN FALSE;
      END IF;
    END IF;
  END IF;

  IF target_school_id IS NULL
     OR v_required_tier NOT IN ('basic', 'standard', 'premium') THEN
    RETURN FALSE;
  END IF;

  SELECT s.created_at
  INTO school_created
  FROM public.schools AS s
  WHERE s.id = target_school_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF to_regclass('public.cp_platform_settings') IS NOT NULL THEN
    SELECT
      greatest(coalesce(s.default_trial_days, 30), 1),
      greatest(coalesce(s.grace_period_days, 0), 0),
      coalesce(s.auto_deactivate_expired_schools, true)
    INTO v_trial_days, v_grace_days, v_auto_deactivate
    FROM public.cp_platform_settings AS s
    WHERE s.id = 'global'
    LIMIT 1;
  END IF;

  v_trial_days := coalesce(v_trial_days, 30);
  v_grace_days := coalesce(v_grace_days, 0);
  v_auto_deactivate := coalesce(v_auto_deactivate, true);

  -- Evaluate latest active subscription FIRST so explicit 'basic'/'standard'/'premium'
  -- takes effect immediately regardless of schools.created_at.
  SELECT
    lower(pg_catalog.btrim(coalesce(sub.plan::text, ''))),
    sub.end_date
  INTO active_plan, active_end_date
  FROM public.subscriptions AS sub
  WHERE sub.school_id = target_school_id
    AND lower(pg_catalog.btrim(coalesce(sub.status::text, ''))) = 'active'
  ORDER BY sub.end_date DESC NULLS LAST, sub.created_at DESC NULLS LAST, sub.id DESC
  LIMIT 1;

  IF active_plan IN ('basic', 'standard', 'premium') THEN
    IF v_auto_deactivate
       AND active_end_date IS NOT NULL
       AND ((active_end_date AT TIME ZONE 'UTC')::date + v_grace_days) < (pg_catalog.now() AT TIME ZONE 'UTC')::date THEN
      RETURN FALSE;
    END IF;

    IF v_required_tier = 'basic' THEN
      RETURN active_plan IN ('basic', 'standard', 'premium');
    ELSIF v_required_tier = 'standard' THEN
      RETURN active_plan IN ('standard', 'premium');
    ELSE
      RETURN active_plan = 'premium';
    END IF;
  END IF;

  IF active_plan = 'trial' THEN
    IF active_end_date IS NOT NULL THEN
      RETURN ((active_end_date AT TIME ZONE 'UTC')::date + v_grace_days) >= (pg_catalog.now() AT TIME ZONE 'UTC')::date;
    END IF;
    RETURN school_created IS NOT NULL
      AND school_created >= (pg_catalog.now() - pg_catalog.make_interval(days => v_trial_days));
  END IF;

  -- Only schools with no subscription record at all fall back to the automatic
  -- school-creation trial window; inactive/expired subscriptions stay locked.
  SELECT EXISTS (
    SELECT 1
    FROM public.subscriptions AS sub
    WHERE sub.school_id = target_school_id
  ) INTO has_any_subscription;

  IF NOT has_any_subscription THEN
    RETURN school_created IS NOT NULL
      AND school_created >= (pg_catalog.now() - pg_catalog.make_interval(days => v_trial_days));
  END IF;

  RETURN FALSE;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.check_school_access(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_school_access(uuid, text)
  TO authenticated, service_role;

-- 2. Gate all 8 lookup/context branches in private.parent_portal_can_view_context
--    behind Standard+ access & active parent-student access.
CREATE OR REPLACE FUNCTION private.parent_portal_can_view_context(
  p_context text,
  p_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
  SELECT CASE p_context
    WHEN 'school' THEN
      public.check_school_access(p_id, 'standard'::text)
      AND EXISTS (
        SELECT 1
        FROM public.parent_student_links AS l
        WHERE l.parent_user_id = (SELECT auth.uid())
          AND l.status = 'active'
          AND private.parent_portal_can_access_student(l.student_id)
          AND (
            l.school_id = p_id
            OR EXISTS (SELECT 1 FROM public.students AS s WHERE s.id = l.student_id AND s.school_id = p_id)
            OR EXISTS (SELECT 1 FROM public.student_enrollments AS e WHERE e.student_id = l.student_id AND e.school_id = p_id)
            OR EXISTS (SELECT 1 FROM public.student_fees AS f WHERE f.student_id = l.student_id AND f.school_id = p_id)
            OR EXISTS (SELECT 1 FROM public.payment_transactions AS pt WHERE pt.student_id = l.student_id AND pt.school_id = p_id)
            OR EXISTS (
              SELECT 1 FROM public.attendance AS a
              JOIN public.attendance_records AS ar ON ar.attendance_id = a.id
              WHERE ar.student_id = l.student_id AND a.school_id = p_id
            )
            OR EXISTS (
              SELECT 1 FROM public.grades AS g
              JOIN public.grade_records AS gr ON gr.grade_id = g.id
              WHERE gr.student_id = l.student_id AND g.school_id = p_id
            )
          )
      )
    WHEN 'class' THEN
      EXISTS (
        SELECT 1 FROM public.student_enrollments AS e
        JOIN public.parent_student_links AS l ON l.student_id = e.student_id
        WHERE e.class_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.student_fees AS f
        JOIN public.parent_student_links AS l ON l.student_id = f.student_id
        WHERE f.class_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.attendance AS a
        JOIN public.attendance_records AS ar ON ar.attendance_id = a.id
        JOIN public.parent_student_links AS l ON l.student_id = ar.student_id
        WHERE a.class_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.grades AS g
        JOIN public.grade_records AS gr ON gr.grade_id = g.id
        JOIN public.parent_student_links AS l ON l.student_id = gr.student_id
        WHERE g.class_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    WHEN 'academic_year' THEN
      EXISTS (
        SELECT 1 FROM public.student_enrollments AS e
        JOIN public.parent_student_links AS l ON l.student_id = e.student_id
        WHERE e.academic_year_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.student_fees AS f
        JOIN public.parent_student_links AS l ON l.student_id = f.student_id
        WHERE f.academic_year_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.attendance AS a
        JOIN public.attendance_records AS ar ON ar.attendance_id = a.id
        JOIN public.parent_student_links AS l ON l.student_id = ar.student_id
        WHERE a.academic_year_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.grades AS g
        JOIN public.grade_records AS gr ON gr.grade_id = g.id
        JOIN public.parent_student_links AS l ON l.student_id = gr.student_id
        WHERE g.academic_year_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    WHEN 'term' THEN
      EXISTS (
        SELECT 1 FROM public.student_enrollments AS e
        JOIN public.parent_student_links AS l ON l.student_id = e.student_id
        WHERE e.term_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.student_fees AS f
        JOIN public.parent_student_links AS l ON l.student_id = f.student_id
        WHERE f.term_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.attendance AS a
        JOIN public.attendance_records AS ar ON ar.attendance_id = a.id
        JOIN public.parent_student_links AS l ON l.student_id = ar.student_id
        WHERE a.term_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.grades AS g
        JOIN public.grade_records AS gr ON gr.grade_id = g.id
        JOIN public.parent_student_links AS l ON l.student_id = gr.student_id
        WHERE g.term_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    WHEN 'subject' THEN
      EXISTS (
        SELECT 1 FROM public.attendance AS a
        JOIN public.attendance_records AS ar ON ar.attendance_id = a.id
        JOIN public.parent_student_links AS l ON l.student_id = ar.student_id
        WHERE a.subject_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
      OR EXISTS (
        SELECT 1 FROM public.grades AS g
        JOIN public.grade_records AS gr ON gr.grade_id = g.id
        JOIN public.parent_student_links AS l ON l.student_id = gr.student_id
        WHERE g.subject_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    WHEN 'period' THEN
      EXISTS (
        SELECT 1 FROM public.attendance AS a
        JOIN public.attendance_records AS ar ON ar.attendance_id = a.id
        JOIN public.parent_student_links AS l ON l.student_id = ar.student_id
        WHERE a.period_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    WHEN 'assessment' THEN
      EXISTS (
        SELECT 1 FROM public.grades AS g
        JOIN public.grade_records AS gr ON gr.grade_id = g.id
        JOIN public.parent_student_links AS l ON l.student_id = gr.student_id
        WHERE g.assessment_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    WHEN 'assessment_category' THEN
      EXISTS (
        SELECT 1 FROM public.grades AS g
        JOIN public.grade_records AS gr ON gr.grade_id = g.id
        JOIN public.parent_student_links AS l ON l.student_id = gr.student_id
        WHERE g.category_id = p_id AND l.parent_user_id = (SELECT auth.uid()) AND l.status = 'active'
          AND public.check_school_access(l.school_id, 'standard'::text)
      )
    ELSE FALSE
  END
$function$;

REVOKE ALL ON FUNCTION private.parent_portal_can_view_context(text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.parent_portal_can_view_context(text, uuid)
  TO authenticated;

-- 3. Require Standard+ access in private.student_timetable_teacher_names when called by parents.
CREATE OR REPLACE FUNCTION private.student_timetable_teacher_names(
  p_class_id uuid
)
RETURNS TABLE (
  teacher_id uuid,
  full_name text,
  is_class_teacher boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
  WITH caller_student AS (
    SELECT student.id AS student_id, student.class_id, student.school_id
    FROM public.students AS student
    JOIN public.profiles AS caller_profile
      ON caller_profile.id = student.id
     AND caller_profile.school_id = student.school_id
    WHERE student.id = (SELECT auth.uid())
      AND lower(private.current_profile_role()) = 'student'
      AND public.check_school_access(student.school_id, 'premium'::text)

    UNION

    SELECT student.id AS student_id, student.class_id, student.school_id
    FROM public.parent_student_links AS link
    JOIN public.students AS student
      ON student.id = link.student_id
     AND student.school_id = link.school_id
    JOIN public.profiles AS parent_profile
      ON parent_profile.id = link.parent_user_id
     AND lower(parent_profile.role) = 'parent'
     AND lower(parent_profile.status) = 'active'
    WHERE link.parent_user_id = (SELECT auth.uid())
      AND link.status = 'active'
      AND link.school_id = student.school_id
      AND lower(private.current_profile_role()) = 'parent'
      AND public.check_school_access(student.school_id, 'standard'::text)
  ),
  authorized_class AS (
    SELECT caller.class_id, caller.school_id
    FROM caller_student AS caller
    WHERE caller.class_id = p_class_id

    UNION

    SELECT p_class_id, caller.school_id
    FROM caller_student AS caller
    WHERE EXISTS (
      SELECT 1
      FROM public.grade_records AS grade_record
      JOIN public.grades AS grade
        ON grade.id = grade_record.grade_id
      WHERE grade_record.student_id = caller.student_id
        AND grade.class_id = p_class_id
        AND grade.school_id = caller.school_id
    )
    OR EXISTS (
      SELECT 1
      FROM public.attendance_records AS attendance_record
      JOIN public.attendance AS attendance_session
        ON attendance_session.id = attendance_record.attendance_id
      WHERE attendance_record.student_id = caller.student_id
        AND attendance_session.class_id = p_class_id
        AND attendance_session.school_id = caller.school_id
    )
  ),
  class_teachers AS (
    SELECT assignment.teacher_id, true AS is_class_teacher
    FROM authorized_class AS caller
    JOIN public.teacher_assignments AS assignment
      ON assignment.class_id = caller.class_id
     AND assignment.school_id = caller.school_id
    WHERE assignment.is_class_teacher IS true
      AND lower(assignment.status) = 'active'
      AND assignment.teacher_id IS NOT NULL
  ),
  timetable_teachers AS (
    SELECT lesson.teacher_id, false AS is_class_teacher
    FROM authorized_class AS caller
    JOIN public.timetables AS timetable
      ON timetable.class_id = caller.class_id
     AND timetable.school_id = caller.school_id
    JOIN public.timetable_lessons AS lesson
      ON lesson.timetable_id = timetable.id
     AND lesson.school_id = timetable.school_id
    WHERE lower(timetable.status) = 'active'
      AND lesson.teacher_id IS NOT NULL
  ),
  record_teachers AS (
    SELECT grade.created_by AS teacher_id, false AS is_class_teacher
    FROM caller_student AS caller
    JOIN public.grade_records AS grade_record
      ON grade_record.student_id = caller.student_id
    JOIN public.grades AS grade
      ON grade.id = grade_record.grade_id
     AND grade.class_id = p_class_id
     AND grade.school_id = caller.school_id
    WHERE grade.created_by IS NOT NULL

    UNION ALL

    SELECT attendance_session.teacher_id AS teacher_id, false AS is_class_teacher
    FROM caller_student AS caller
    JOIN public.attendance_records AS attendance_record
      ON attendance_record.student_id = caller.student_id
    JOIN public.attendance AS attendance_session
      ON attendance_session.id = attendance_record.attendance_id
     AND attendance_session.class_id = p_class_id
     AND attendance_session.school_id = caller.school_id
    WHERE attendance_session.teacher_id IS NOT NULL
  ),
  allowed_teachers AS (
    SELECT teacher_id, bool_or(is_class_teacher) AS is_class_teacher
    FROM (
      SELECT * FROM class_teachers
      UNION ALL
      SELECT * FROM timetable_teachers
      UNION ALL
      SELECT * FROM record_teachers
    ) AS linked_teachers
    GROUP BY teacher_id
  )
  SELECT allowed.teacher_id, teacher_profile.full_name, allowed.is_class_teacher
  FROM allowed_teachers AS allowed
  JOIN caller_student AS caller ON true
  JOIN public.profiles AS teacher_profile
    ON teacher_profile.id = allowed.teacher_id
   AND teacher_profile.school_id = caller.school_id
   AND lower(teacher_profile.role) = 'teacher'
  WHERE (SELECT auth.uid()) IS NOT NULL;
$function$;

REVOKE ALL ON FUNCTION private.student_timetable_teacher_names(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.student_timetable_teacher_names(uuid)
  TO authenticated;

-- 4. Defense-in-depth AS RESTRICTIVE SELECT policies for Parent role ('standard'+)
--    mirroring student_librarian_premium_*.
DROP POLICY IF EXISTS parent_portal_standard_profiles ON public.profiles;
CREATE POLICY parent_portal_standard_profiles
  ON public.profiles
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    coalesce(lower((SELECT private.current_profile_role())), '') <> 'parent'
    OR id = (SELECT auth.uid())
    OR (SELECT public.is_super_admin())
    OR public.check_school_access(school_id, 'standard'::text)
  );

DROP POLICY IF EXISTS parent_portal_standard_schools ON public.schools;
CREATE POLICY parent_portal_standard_schools
  ON public.schools
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    coalesce(lower((SELECT private.current_profile_role())), '') <> 'parent'
    OR (SELECT public.is_super_admin())
    OR public.check_school_access(id, 'standard'::text)
  );

DO $parent_standard_guards$
DECLARE
  v_table_name text;
  v_policy_name text;
BEGIN
  FOREACH v_table_name IN ARRAY ARRAY[
    'parent_student_links',
    'students',
    'student_enrollments',
    'student_fees',
    'payment_transactions',
    'payment_allocations',
    'attendance',
    'attendance_records',
    'grades',
    'grade_records',
    'student_report_cards',
    'historical_academic_summaries',
    'historical_subject_results',
    'timetables',
    'timetable_lessons',
    'announcements',
    'classes',
    'academic_years',
    'terms',
    'subjects',
    'periods',
    'assessments',
    'assessment_categories',
    'parent_messages'
  ]
  LOOP
    IF to_regclass(pg_catalog.format('public.%I', v_table_name)) IS NOT NULL THEN
      v_policy_name := 'parent_portal_standard_' || v_table_name;
      EXECUTE pg_catalog.format('DROP POLICY IF EXISTS %I ON public.%I', v_policy_name, v_table_name);
      EXECUTE pg_catalog.format(
        'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (coalesce(lower((SELECT private.current_profile_role())), '''') <> ''parent'' OR (SELECT public.is_super_admin()) OR public.check_school_access(school_id, ''standard''::text))',
        v_policy_name,
        v_table_name
      );
    END IF;
  END LOOP;
END
$parent_standard_guards$;

COMMIT;
