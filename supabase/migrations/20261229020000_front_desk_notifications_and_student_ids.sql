-- Receptions & Front Desk enhancements:
-- 1. Ensure private.front_desk_student_in_school has schema USAGE + EXECUTE grants
--    for authenticated RLS evaluation.
-- 2. Expose only minimal student lookup fields (id, student_code, full_name, is_active)
--    to active admins and receptionists via a scoped SECURITY DEFINER RPC so sensitive
--    student profile/health columns on public.students remain restricted.
-- 3. Notify the assigned active staff host (if any and distinct from the receptionist/actor)
--    in public.notifications on visitor check-in, triggering both in-app bell updates and
--    Web Push via push_notifications_insert.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.front_desk_student_in_school(
  p_student_id uuid,
  p_school_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.students AS student
    WHERE student.id = p_student_id
      AND student.school_id = p_school_id
      AND COALESCE(student.is_archived, false) = false
  )
  AND EXISTS (
    SELECT 1
    FROM public.profiles AS actor
    WHERE actor.id = (SELECT auth.uid())
      AND actor.school_id = p_school_id
      AND pg_catalog.lower(pg_catalog.btrim(coalesce(actor.status, ''))) = 'active'
      AND (
        pg_catalog.lower(pg_catalog.btrim(coalesce(actor.role, ''))) IN ('admin', 'receptionist')
        OR public.is_super_admin()
      )
  );
$function$;

GRANT USAGE ON SCHEMA private TO authenticated;
REVOKE ALL ON FUNCTION private.front_desk_student_in_school(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.front_desk_student_in_school(uuid, uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_front_desk_students()
RETURNS TABLE (
  id uuid,
  student_code text,
  full_name text,
  is_active boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_school_id uuid;
  v_role text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.';
  END IF;

  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'An active account is required.';
  END IF;

  SELECT p.school_id, p.role
    INTO v_school_id, v_role
  FROM public.profiles AS p
  WHERE p.id = v_user_id;

  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'No school is associated with this account.';
  END IF;

  IF pg_catalog.lower(pg_catalog.btrim(coalesce(v_role, ''))) NOT IN ('admin', 'receptionist') THEN
    RAISE EXCEPTION 'Only active school administrators and receptionists can view front desk student options.';
  END IF;

  RETURN QUERY
  SELECT
    student.id,
    student.student_id::text AS student_code,
    coalesce(student_profile.full_name, '')::text AS full_name,
    (pg_catalog.lower(pg_catalog.btrim(coalesce(student_profile.status, ''))) = 'active') AS is_active
  FROM public.students AS student
  JOIN public.profiles AS student_profile
    ON student_profile.id = student.id
   AND student_profile.school_id = student.school_id
  WHERE student.school_id = v_school_id
    AND coalesce(student.is_archived, false) = false
    AND pg_catalog.lower(pg_catalog.btrim(coalesce(student_profile.role, ''))) = 'student'
  ORDER BY
    pg_catalog.lower(coalesce(student_profile.full_name, '')) ASC,
    student.student_id ASC;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_front_desk_students() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_front_desk_students() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.notify_front_desk_host()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_visitor text;
  v_purpose text;
  v_dept text;
  v_message text;
BEGIN
  IF NEW.school_id IS NULL
    OR NEW.host_profile_id IS NULL
    OR NEW.host_profile_id IS NOT DISTINCT FROM NEW.created_by
    OR pg_catalog.lower(pg_catalog.btrim(coalesce(NEW.status, ''))) <> 'checked_in' THEN
    RETURN NEW;
  END IF;

  -- Notify only active staff members within the same school.
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS host
    WHERE host.id = NEW.host_profile_id
      AND host.school_id = NEW.school_id
      AND pg_catalog.lower(pg_catalog.btrim(coalesce(host.status, ''))) = 'active'
      AND pg_catalog.lower(pg_catalog.btrim(coalesce(host.role, ''))) IN (
        'admin', 'teacher', 'accountant', 'librarian', 'receptionist'
      )
  ) THEN
    RETURN NEW;
  END IF;

  v_visitor := coalesce(nullif(pg_catalog.btrim(coalesce(NEW.visitor_name, '')), ''), 'A visitor');
  v_purpose := pg_catalog.btrim(coalesce(NEW.visit_purpose, ''));
  v_dept := pg_catalog.btrim(coalesce(NEW.department, ''));

  v_message := v_visitor || ' checked in at the Front Desk';
  IF v_dept <> '' AND v_purpose <> '' THEN
    v_message := v_message || ' (' || v_dept || '): ' || v_purpose;
  ELSIF v_purpose <> '' THEN
    v_message := v_message || ': ' || v_purpose;
  ELSIF v_dept <> '' THEN
    v_message := v_message || ' (' || v_dept || ').';
  ELSE
    v_message := v_message || '.';
  END IF;
  v_message := pg_catalog.left(v_message, 240);

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.school_id,
    NEW.host_profile_id,
    'Visitor Arrived at Front Desk',
    v_message,
    'front_desk_visitor',
    false
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_front_desk_host() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_notify_front_desk_host ON public.front_desk_visits;
CREATE TRIGGER trg_notify_front_desk_host
  AFTER INSERT ON public.front_desk_visits
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_front_desk_host();

DROP POLICY IF EXISTS "Only database events create front desk visitor notices"
  ON public.notifications;
CREATE POLICY "Only database events create front desk visitor notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    pg_catalog.lower(pg_catalog.btrim(coalesce(type, ''))) <> 'front_desk_visitor'
    OR pg_catalog.pg_trigger_depth() > 0
  );
