-- Fix dashboard Student Enrollment card filters so 'This Year' ('year') tracks
-- the school's active Academic Year instead of resetting to 0 every calendar
-- Jan 1, and 'This Term' ('term') tracks the active Semester/Term cleanly.

BEGIN;

CREATE INDEX IF NOT EXISTS student_enrollments_school_term_student_idx
  ON public.student_enrollments (school_id, term_id, student_id);

CREATE OR REPLACE FUNCTION public.get_dashboard_stats(
  p_school_id uuid,
  p_user_id uuid,
  p_role text,
  p_filter_type text DEFAULT 'year'::text,
  p_custom_start timestamp without time zone DEFAULT NULL,
  p_custom_end timestamp without time zone DEFAULT NULL
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
DECLARE
  caller_id uuid := (SELECT auth.uid());
  caller_school_id uuid;
  caller_role text;
  caller_status text;
  caller_archived boolean := false;
  total_count integer := 0;
  active_count integer := 0;
  boys_count integer := 0;
  girls_count integer := 0;
  active_year_id uuid;
  active_term_id uuid;
  start_date timestamp;
  end_date timestamp;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to view dashboard statistics.' USING errcode = '42501';
  END IF;

  SELECT
    p.school_id,
    lower(pg_catalog.btrim(coalesce(p.role, ''))),
    lower(pg_catalog.btrim(coalesce(p.status, ''))),
    coalesce(p.is_archived, false)
  INTO caller_school_id, caller_role, caller_status, caller_archived
  FROM public.profiles AS p
  WHERE p.id = caller_id;

  IF NOT FOUND
     OR caller_archived
     OR caller_status <> 'active'
     OR caller_role NOT IN ('admin', 'teacher', 'accountant', 'librarian') THEN
    RAISE EXCEPTION 'This account cannot view enrollment statistics.' USING errcode = '42501';
  END IF;

  IF p_user_id IS DISTINCT FROM caller_id
     OR p_school_id IS DISTINCT FROM caller_school_id
     OR lower(pg_catalog.btrim(coalesce(p_role, ''))) IS DISTINCT FROM caller_role THEN
    RAISE EXCEPTION 'Dashboard identity and school must match the signed-in profile.'
      USING errcode = '42501';
  END IF;

  IF p_filter_type IS NULL
     OR p_filter_type NOT IN ('today', 'week', 'month', 'term', 'year', 'custom') THEN
    RAISE EXCEPTION 'Unsupported dashboard date filter.' USING errcode = '22023';
  END IF;

  SELECT ay.id
  INTO active_year_id
  FROM public.academic_years AS ay
  WHERE ay.school_id = caller_school_id
    AND lower(pg_catalog.btrim(coalesce(ay.status, ''))) = 'active'
  LIMIT 1;

  IF p_filter_type = 'term' THEN
    SELECT t.id
    INTO active_term_id
    FROM public.terms AS t
    WHERE t.school_id = caller_school_id
      AND (active_year_id IS NULL OR t.academic_year_id = active_year_id)
      AND coalesce(t.is_archived, false) = false
    ORDER BY
      (lower(pg_catalog.btrim(coalesce(t.status, ''))) = 'active') DESC NULLS LAST,
      (t.start_date <= CURRENT_DATE) DESC NULLS LAST,
      t.start_date DESC NULLS LAST
    LIMIT 1;
  END IF;

  -- Resolve rolling/custom date window when applicable or when no academic year/term exists.
  IF p_filter_type = 'today' THEN
    start_date := pg_catalog.date_trunc('day'::text, now())::timestamp;
    end_date := now()::timestamp;
  ELSIF p_filter_type = 'week' THEN
    start_date := (now() - interval '7 days')::timestamp;
    end_date := now()::timestamp;
  ELSIF p_filter_type = 'month' THEN
    start_date := pg_catalog.date_trunc('month'::text, now())::timestamp;
    end_date := now()::timestamp;
  ELSIF p_filter_type = 'term' AND active_term_id IS NULL THEN
    start_date := pg_catalog.date_trunc('month'::text, now())::timestamp;
    end_date := now()::timestamp;
  ELSIF p_filter_type = 'year' AND active_year_id IS NULL THEN
    start_date := pg_catalog.date_trunc('year'::text, now())::timestamp;
    end_date := now()::timestamp;
  ELSIF p_filter_type = 'custom' THEN
    IF p_custom_start IS NOT NULL AND p_custom_end IS NOT NULL
       AND p_custom_start <= p_custom_end THEN
      start_date := p_custom_start;
      end_date := p_custom_end;
    ELSE
      RAISE EXCEPTION 'Custom date range is invalid.' USING errcode = '22023';
    END IF;
  END IF;

  IF p_filter_type = 'year' AND active_year_id IS NOT NULL THEN
    IF caller_role = 'teacher' THEN
      SELECT
        count(DISTINCT s.id),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(p.status, 'active'))) = 'active' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'male' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'female' THEN s.id END)
      INTO total_count, active_count, boys_count, girls_count
      FROM public.students AS s
      LEFT JOIN public.profiles AS p ON p.id = s.id
      JOIN public.student_enrollments AS se
        ON se.student_id = s.id
       AND se.school_id = caller_school_id
       AND se.academic_year_id = active_year_id
       AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
           NOT IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
      JOIN public.teacher_assignments AS ta
        ON ta.class_id = se.class_id
       AND ta.school_id = caller_school_id
       AND ta.teacher_id = caller_id
      WHERE s.school_id = caller_school_id
        AND (p.id IS NULL OR (p.school_id = caller_school_id AND coalesce(p.is_archived, false) = false));
    ELSE
      SELECT
        count(DISTINCT s.id),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(p.status, 'active'))) = 'active' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'male' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'female' THEN s.id END)
      INTO total_count, active_count, boys_count, girls_count
      FROM public.students AS s
      LEFT JOIN public.profiles AS p ON p.id = s.id
      WHERE s.school_id = caller_school_id
        AND (p.id IS NULL OR (p.school_id = caller_school_id AND coalesce(p.is_archived, false) = false))
        AND (
          EXISTS (
            SELECT 1
            FROM public.student_enrollments AS se
            WHERE se.school_id = caller_school_id
              AND se.student_id = s.id
              AND se.academic_year_id = active_year_id
              AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
                  NOT IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
          )
          OR (
            s.academic_year_id = active_year_id
            AND NOT EXISTS (
              SELECT 1
              FROM public.student_enrollments AS se_any
              WHERE se_any.school_id = caller_school_id
                AND se_any.student_id = s.id
                AND se_any.academic_year_id = active_year_id
            )
          )
        );
    END IF;
  ELSIF p_filter_type = 'term' AND active_term_id IS NOT NULL THEN
    IF caller_role = 'teacher' THEN
      SELECT
        count(DISTINCT s.id),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(p.status, 'active'))) = 'active' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'male' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'female' THEN s.id END)
      INTO total_count, active_count, boys_count, girls_count
      FROM public.students AS s
      LEFT JOIN public.profiles AS p ON p.id = s.id
      JOIN public.student_enrollments AS se
        ON se.student_id = s.id
       AND se.school_id = caller_school_id
       AND se.term_id = active_term_id
       AND (active_year_id IS NULL OR se.academic_year_id = active_year_id)
       AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
           NOT IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
      JOIN public.teacher_assignments AS ta
        ON ta.class_id = se.class_id
       AND ta.school_id = caller_school_id
       AND ta.teacher_id = caller_id
      WHERE s.school_id = caller_school_id
        AND (p.id IS NULL OR (p.school_id = caller_school_id AND coalesce(p.is_archived, false) = false));
    ELSE
      SELECT
        count(DISTINCT s.id),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(p.status, 'active'))) = 'active' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'male' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'female' THEN s.id END)
      INTO total_count, active_count, boys_count, girls_count
      FROM public.students AS s
      LEFT JOIN public.profiles AS p ON p.id = s.id
      JOIN public.student_enrollments AS se
        ON se.student_id = s.id
       AND se.school_id = caller_school_id
       AND se.term_id = active_term_id
       AND (active_year_id IS NULL OR se.academic_year_id = active_year_id)
       AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
           NOT IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
      WHERE s.school_id = caller_school_id
        AND (p.id IS NULL OR (p.school_id = caller_school_id AND coalesce(p.is_archived, false) = false));
    END IF;
  ELSE
    IF caller_role = 'teacher' THEN
      SELECT
        count(DISTINCT s.id),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(p.status, ''))) = 'active' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'male' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'female' THEN s.id END)
      INTO total_count, active_count, boys_count, girls_count
      FROM public.students AS s
      JOIN public.profiles AS p ON p.id = s.id
      JOIN public.student_enrollments AS se
        ON se.student_id = s.id
       AND se.school_id = caller_school_id
       AND (active_year_id IS NULL OR se.academic_year_id = active_year_id)
       AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
           NOT IN ('transferred', 'graduated', 'withdrawn', 'cancelled', 'dropped')
      JOIN public.teacher_assignments AS ta
        ON ta.class_id = se.class_id
       AND ta.school_id = caller_school_id
       AND ta.teacher_id = caller_id
      WHERE s.school_id = caller_school_id
        AND p.school_id = caller_school_id
        AND coalesce(p.is_archived, false) = false
        AND p.created_at >= start_date
        AND p.created_at <= end_date;
    ELSE
      SELECT
        count(DISTINCT s.id),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(p.status, ''))) = 'active' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'male' THEN s.id END),
        count(DISTINCT CASE WHEN lower(pg_catalog.btrim(coalesce(s.gender, ''))) = 'female' THEN s.id END)
      INTO total_count, active_count, boys_count, girls_count
      FROM public.students AS s
      JOIN public.profiles AS p ON p.id = s.id
      WHERE s.school_id = caller_school_id
        AND p.school_id = caller_school_id
        AND coalesce(p.is_archived, false) = false
        AND p.created_at >= start_date
        AND p.created_at <= end_date;
    END IF;
  END IF;

  RETURN pg_catalog.json_build_object(
    'total', coalesce(total_count, 0),
    'active', coalesce(active_count, 0),
    'boys', coalesce(boys_count, 0),
    'girls', coalesce(girls_count, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_dashboard_stats(
  p_school_id uuid,
  p_user_id uuid,
  p_role text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $$
BEGIN
  RETURN public.get_dashboard_stats(
    p_school_id, p_user_id, p_role, 'year'::text, NULL::timestamp, NULL::timestamp
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_dashboard_stats(
  uuid, uuid, text, text, timestamp without time zone, timestamp without time zone
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_stats(
  uuid, uuid, text, text, timestamp without time zone, timestamp without time zone
) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.get_dashboard_stats(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_stats(uuid, uuid, text)
  TO authenticated;

COMMIT;
