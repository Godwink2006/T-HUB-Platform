-- Historical academic summaries and per-subject results for schools onboarding
-- at an assessment-period boundary within an active academic year.
-- Historical writes are audited without generating grade or attendance push notifications.

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.historical_academic_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  class_id uuid NOT NULL REFERENCES public.classes(id),
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id),
  term_id uuid NOT NULL REFERENCES public.terms(id),
  assessment_id uuid NOT NULL REFERENCES public.assessments(id),
  present_count integer NOT NULL DEFAULT 0 CHECK (present_count >= 0),
  absent_count integer NOT NULL DEFAULT 0 CHECK (absent_count >= 0),
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (school_id, student_id, academic_year_id, term_id, assessment_id)
);

CREATE TABLE IF NOT EXISTS public.historical_subject_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  summary_id uuid NOT NULL REFERENCES public.historical_academic_summaries(id) ON DELETE CASCADE,
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id),
  term_id uuid NOT NULL REFERENCES public.terms(id),
  assessment_id uuid NOT NULL REFERENCES public.assessments(id),
  subject_id uuid NOT NULL REFERENCES public.subjects(id),
  score numeric NOT NULL CHECK (score >= 0),
  maximum_marks numeric NOT NULL CHECK (maximum_marks > 0),
  remarks text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (score <= maximum_marks),
  UNIQUE (summary_id, subject_id),
  UNIQUE (school_id, student_id, academic_year_id, term_id, assessment_id, subject_id)
);

-- Cover all foreign keys and common lookup patterns.
CREATE INDEX IF NOT EXISTS historical_academic_summaries_scope_idx
  ON public.historical_academic_summaries (school_id, academic_year_id, term_id, assessment_id, class_id);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_student_year_idx
  ON public.historical_academic_summaries (student_id, academic_year_id);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_class_id_idx
  ON public.historical_academic_summaries (class_id);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_academic_year_id_idx
  ON public.historical_academic_summaries (academic_year_id);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_term_id_idx
  ON public.historical_academic_summaries (term_id);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_assessment_id_idx
  ON public.historical_academic_summaries (assessment_id);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_created_by_idx
  ON public.historical_academic_summaries (created_by);

CREATE INDEX IF NOT EXISTS historical_academic_summaries_updated_by_idx
  ON public.historical_academic_summaries (updated_by);

CREATE INDEX IF NOT EXISTS historical_subject_results_student_year_idx
  ON public.historical_subject_results (school_id, student_id, academic_year_id, term_id, assessment_id);

CREATE INDEX IF NOT EXISTS historical_subject_results_student_id_idx
  ON public.historical_subject_results (student_id);

CREATE INDEX IF NOT EXISTS historical_subject_results_academic_year_id_idx
  ON public.historical_subject_results (academic_year_id);

CREATE INDEX IF NOT EXISTS historical_subject_results_term_id_idx
  ON public.historical_subject_results (term_id);

CREATE INDEX IF NOT EXISTS historical_subject_results_assessment_id_idx
  ON public.historical_subject_results (assessment_id);

CREATE INDEX IF NOT EXISTS historical_subject_results_subject_id_idx
  ON public.historical_subject_results (subject_id);

CREATE INDEX IF NOT EXISTS historical_subject_results_created_by_idx
  ON public.historical_subject_results (created_by);

CREATE INDEX IF NOT EXISTS historical_subject_results_updated_by_idx
  ON public.historical_subject_results (updated_by);

ALTER TABLE public.historical_academic_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.historical_subject_results ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.historical_academic_summaries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.historical_academic_summaries TO authenticated;
GRANT ALL ON TABLE public.historical_academic_summaries TO service_role;

REVOKE ALL ON TABLE public.historical_subject_results FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.historical_subject_results TO authenticated;
GRANT ALL ON TABLE public.historical_subject_results TO service_role;

-- Restrictive guards on historical_academic_summaries
DROP POLICY IF EXISTS "active_user_guard" ON public.historical_academic_summaries;
CREATE POLICY "active_user_guard"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT private.is_active_authenticated_user()))
  WITH CHECK ((SELECT private.is_active_authenticated_user()));

DROP POLICY IF EXISTS "student_librarian_premium_historical_academic_summaries"
  ON public.historical_academic_summaries;
CREATE POLICY "student_librarian_premium_historical_academic_summaries"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    CASE
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'librarian' THEN false
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'student'
        THEN public.check_school_access(school_id, 'premium'::text)
      ELSE true
    END
  )
  WITH CHECK (
    CASE
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'librarian' THEN false
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'student'
        THEN public.check_school_access(school_id, 'premium'::text)
      ELSE true
    END
  );

DROP POLICY IF EXISTS "parent_portal_read_only_historical_academic_summaries_insert"
  ON public.historical_academic_summaries;
CREATE POLICY "parent_portal_read_only_historical_academic_summaries_insert"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "parent_portal_read_only_historical_academic_summaries_update"
  ON public.historical_academic_summaries;
CREATE POLICY "parent_portal_read_only_historical_academic_summaries_update"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (COALESCE((SELECT private.current_profile_role()) <> 'parent', true))
  WITH CHECK (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "parent_portal_read_only_historical_academic_summaries_delete"
  ON public.historical_academic_summaries;
CREATE POLICY "parent_portal_read_only_historical_academic_summaries_delete"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "tenant_active_guard_insert" ON public.historical_academic_summaries;
CREATE POLICY "tenant_active_guard_insert"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_school_active(school_id));

DROP POLICY IF EXISTS "tenant_active_guard_update" ON public.historical_academic_summaries;
CREATE POLICY "tenant_active_guard_update"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.is_school_active(school_id))
  WITH CHECK (public.is_school_active(school_id));

DROP POLICY IF EXISTS "tenant_active_guard_delete" ON public.historical_academic_summaries;
CREATE POLICY "tenant_active_guard_delete"
  ON public.historical_academic_summaries
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (public.is_school_active(school_id));

DROP POLICY IF EXISTS "historical_academic_summaries_select_authenticated"
  ON public.historical_academic_summaries;
CREATE POLICY "historical_academic_summaries_select_authenticated"
  ON public.historical_academic_summaries
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_super_admin())
    OR (
      school_id = (SELECT public.get_auth_user_school_id())
      AND (
        lower(coalesce((SELECT private.current_profile_role()), '')) = 'admin'
        OR student_id = (SELECT auth.uid())
      )
    )
    OR (
      lower(coalesce((SELECT private.current_profile_role()), '')) = 'parent'
      AND (SELECT private.parent_portal_can_access_student(student_id))
      AND EXISTS (
        SELECT 1
        FROM public.parent_student_links AS link
        WHERE link.parent_user_id = (SELECT auth.uid())
          AND link.student_id = historical_academic_summaries.student_id
          AND link.school_id = historical_academic_summaries.school_id
          AND link.status = 'active'
      )
    )
  );

-- Restrictive guards on historical_subject_results
DROP POLICY IF EXISTS "active_user_guard" ON public.historical_subject_results;
CREATE POLICY "active_user_guard"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT private.is_active_authenticated_user()))
  WITH CHECK ((SELECT private.is_active_authenticated_user()));

DROP POLICY IF EXISTS "student_librarian_premium_historical_subject_results"
  ON public.historical_subject_results;
CREATE POLICY "student_librarian_premium_historical_subject_results"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    CASE
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'librarian' THEN false
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'student'
        THEN public.check_school_access(school_id, 'premium'::text)
      ELSE true
    END
  )
  WITH CHECK (
    CASE
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'librarian' THEN false
      WHEN lower(coalesce((SELECT private.current_profile_role()), '')) = 'student'
        THEN public.check_school_access(school_id, 'premium'::text)
      ELSE true
    END
  );

DROP POLICY IF EXISTS "parent_portal_read_only_historical_subject_results_insert"
  ON public.historical_subject_results;
CREATE POLICY "parent_portal_read_only_historical_subject_results_insert"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "parent_portal_read_only_historical_subject_results_update"
  ON public.historical_subject_results;
CREATE POLICY "parent_portal_read_only_historical_subject_results_update"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (COALESCE((SELECT private.current_profile_role()) <> 'parent', true))
  WITH CHECK (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "parent_portal_read_only_historical_subject_results_delete"
  ON public.historical_subject_results;
CREATE POLICY "parent_portal_read_only_historical_subject_results_delete"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "tenant_active_guard_insert" ON public.historical_subject_results;
CREATE POLICY "tenant_active_guard_insert"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_school_active(school_id));

DROP POLICY IF EXISTS "tenant_active_guard_update" ON public.historical_subject_results;
CREATE POLICY "tenant_active_guard_update"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.is_school_active(school_id))
  WITH CHECK (public.is_school_active(school_id));

DROP POLICY IF EXISTS "tenant_active_guard_delete" ON public.historical_subject_results;
CREATE POLICY "tenant_active_guard_delete"
  ON public.historical_subject_results
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (public.is_school_active(school_id));

DROP POLICY IF EXISTS "historical_subject_results_select_authenticated"
  ON public.historical_subject_results;
CREATE POLICY "historical_subject_results_select_authenticated"
  ON public.historical_subject_results
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_super_admin())
    OR (
      school_id = (SELECT public.get_auth_user_school_id())
      AND (
        lower(coalesce((SELECT private.current_profile_role()), '')) = 'admin'
        OR student_id = (SELECT auth.uid())
      )
    )
    OR (
      lower(coalesce((SELECT private.current_profile_role()), '')) = 'parent'
      AND (SELECT private.parent_portal_can_access_student(student_id))
      AND EXISTS (
        SELECT 1
        FROM public.parent_student_links AS link
        WHERE link.parent_user_id = (SELECT auth.uid())
          AND link.student_id = historical_subject_results.student_id
          AND link.school_id = historical_subject_results.school_id
          AND link.status = 'active'
      )
    )
  );

-- Save or clear one or multiple students' historical summaries and subject results
-- for a single (school, active academic year, term, assessment period, class).
CREATE OR REPLACE FUNCTION public.save_historical_academic_batch(p_batch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_caller_role text;
  v_caller_status text;
  v_caller_school uuid;
  v_is_super_admin boolean := false;
  v_school_text text;
  v_class_text text;
  v_year_text text;
  v_term_text text;
  v_assessment_text text;
  v_school uuid;
  v_class uuid;
  v_year uuid;
  v_term uuid;
  v_assessment uuid;
  v_year_status text;
  v_assessment_name text;
  v_entries jsonb;
  v_entry jsonb;
  v_student_text text;
  v_student uuid;
  v_student_name text;
  v_present integer;
  v_absent integer;
  v_notes text;
  v_subjects jsonb;
  v_subject jsonb;
  v_subject_text text;
  v_subject_id uuid;
  v_subject_name text;
  v_score numeric;
  v_max numeric;
  v_remarks text;
  v_kept_subjects uuid[];
  v_summary_id uuid;
  v_saved_summaries integer := 0;
  v_deleted_summaries integer := 0;
  v_saved_subjects integer := 0;
BEGIN
  IF v_caller_id IS NULL OR NOT (SELECT private.is_active_authenticated_user()) THEN
    RAISE EXCEPTION 'An active signed-in account is required to save historical records.'
      USING ERRCODE = '42501';
  END IF;

  IF p_batch IS NULL OR pg_catalog.jsonb_typeof(p_batch) <> 'object' THEN
    RAISE EXCEPTION 'The historical records payload is invalid.'
      USING ERRCODE = '22023';
  END IF;

  v_is_super_admin := coalesce((SELECT public.is_super_admin()), false);

  SELECT
    lower(btrim(coalesce(profile.role::text, ''))),
    lower(btrim(coalesce(profile.status::text, ''))),
    profile.school_id
  INTO v_caller_role, v_caller_status, v_caller_school
  FROM public.profiles AS profile
  WHERE profile.id = v_caller_id;

  IF NOT v_is_super_admin AND (
    v_caller_role <> 'admin'
    OR v_caller_status <> 'active'
    OR v_caller_school IS NULL
  ) THEN
    RAISE EXCEPTION 'Only active school administrators can save historical academic records.'
      USING ERRCODE = '42501';
  END IF;

  v_school_text := nullif(btrim(coalesce(p_batch->>'school_id', '')), '');
  v_class_text := nullif(btrim(coalesce(p_batch->>'class_id', '')), '');
  v_year_text := nullif(btrim(coalesce(p_batch->>'academic_year_id', '')), '');
  v_term_text := nullif(btrim(coalesce(p_batch->>'term_id', '')), '');
  v_assessment_text := nullif(btrim(coalesce(p_batch->>'assessment_id', '')), '');

  IF v_school_text IS NULL
     OR v_class_text IS NULL
     OR v_year_text IS NULL
     OR v_term_text IS NULL
     OR v_assessment_text IS NULL
     OR v_school_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_class_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_year_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_term_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_assessment_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Choose an academic year, semester, assessment period, and class.'
      USING ERRCODE = '22023';
  END IF;

  v_school := v_school_text::uuid;
  v_class := v_class_text::uuid;
  v_year := v_year_text::uuid;
  v_term := v_term_text::uuid;
  v_assessment := v_assessment_text::uuid;

  IF NOT v_is_super_admin AND v_school IS DISTINCT FROM v_caller_school THEN
    RAISE EXCEPTION 'You can only manage historical records for your own school.'
      USING ERRCODE = '42501';
  END IF;

  IF public.is_school_active(v_school) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'This school is inactive. Historical records cannot be edited until the school is reactivated.'
      USING ERRCODE = '42501';
  END IF;

  SELECT lower(btrim(coalesce(ay.status::text, '')))
    INTO v_year_status
  FROM public.academic_years AS ay
  WHERE ay.id = v_year
    AND ay.school_id = v_school;

  IF v_year_status IS NULL THEN
    RAISE EXCEPTION 'That academic year does not belong to this school.'
      USING ERRCODE = '42501';
  END IF;

  IF v_year_status <> 'active' THEN
    RAISE EXCEPTION 'Historical records can only be entered or edited for the active academic year.'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.classes AS class
    WHERE class.id = v_class
      AND class.school_id = v_school
  ) THEN
    RAISE EXCEPTION 'That class does not belong to this school.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.terms AS term
    WHERE term.id = v_term
      AND term.school_id = v_school
      AND term.academic_year_id = v_year
  ) THEN
    RAISE EXCEPTION 'That semester does not belong to the active academic year.'
      USING ERRCODE = '42501';
  END IF;

  SELECT btrim(assessment.name)
    INTO v_assessment_name
  FROM public.assessments AS assessment
  WHERE assessment.id = v_assessment
    AND assessment.school_id = v_school
    AND (assessment.academic_year_id IS NULL OR assessment.academic_year_id = v_year);

  IF v_assessment_name IS NULL THEN
    RAISE EXCEPTION 'That assessment period does not belong to this school and academic year.'
      USING ERRCODE = '42501';
  END IF;

  v_entries := p_batch->'entries';
  IF v_entries IS NULL OR pg_catalog.jsonb_typeof(v_entries) <> 'array' THEN
    RAISE EXCEPTION 'Provide a valid list of student entries.'
      USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.jsonb_array_length(v_entries) > 200 THEN
    RAISE EXCEPTION 'Save up to 200 students at a time.'
      USING ERRCODE = '22023';
  END IF;

  FOR v_entry IN
    SELECT value FROM pg_catalog.jsonb_array_elements(v_entries)
  LOOP
    IF pg_catalog.jsonb_typeof(v_entry) <> 'object' THEN
      RAISE EXCEPTION 'Each student entry must be a JSON object.'
        USING ERRCODE = '22023';
    END IF;

    v_student_text := nullif(btrim(coalesce(v_entry->>'student_id', '')), '');
    IF v_student_text IS NULL
       OR v_student_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'One or more student identifiers are invalid.'
        USING ERRCODE = '22023';
    END IF;
    v_student := v_student_text::uuid;

    SELECT coalesce(nullif(btrim(profile.full_name), ''), student.student_id, 'Student')
      INTO v_student_name
    FROM public.students AS student
    LEFT JOIN public.profiles AS profile
      ON profile.id = student.id
    WHERE student.id = v_student
      AND student.school_id = v_school;

    IF v_student_name IS NULL THEN
      RAISE EXCEPTION 'One or more selected students do not belong to this school.'
        USING ERRCODE = '42501';
    END IF;

    BEGIN
      v_present := coalesce(nullif(btrim(v_entry->>'present_count'), '')::integer, 0);
      v_absent := coalesce(nullif(btrim(v_entry->>'absent_count'), '')::integer, 0);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Attendance totals for % must be whole numbers.', v_student_name
        USING ERRCODE = '22023';
    END;

    IF v_present < 0 OR v_absent < 0 THEN
      RAISE EXCEPTION 'Attendance counts for % cannot be negative.', v_student_name
        USING ERRCODE = '22023';
    END IF;

    v_notes := nullif(btrim(coalesce(v_entry->>'notes', '')), '');
    v_subjects := coalesce(v_entry->'subjects', '[]'::jsonb);
    IF pg_catalog.jsonb_typeof(v_subjects) <> 'array' THEN
      RAISE EXCEPTION 'Subject entries for % are invalid.', v_student_name
        USING ERRCODE = '22023';
    END IF;

    IF v_present > 0 OR v_absent > 0 THEN
      IF EXISTS (
        SELECT 1
        FROM public.attendance_records AS ar
        JOIN public.attendance AS att
          ON att.id = ar.attendance_id
        LEFT JOIN public.assessments AS att_assessment
          ON att_assessment.id = att.assessment_id
        WHERE att.school_id = v_school
          AND ar.school_id = v_school
          AND ar.student_id = v_student
          AND att.academic_year_id = v_year
          AND att.term_id = v_term
          AND lower(btrim(coalesce(att.status::text, ''))) = 'submitted'
          AND (
            att.assessment_id = v_assessment
            OR lower(btrim(coalesce(att_assessment.name, ''))) = lower(v_assessment_name)
          )
      ) THEN
        RAISE EXCEPTION 'Submitted live T-HUB attendance already exists for % in %.',
          v_student_name, v_assessment_name
          USING ERRCODE = '23505';
      END IF;
    END IF;

    -- Lock this student-period scope to prevent concurrent conflicts.
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        concat_ws('|', 'hist', v_school::text, v_student::text, v_year::text, v_term::text, v_assessment::text),
        0
      )
    );

    -- Empty entry removes an existing summary if present.
    IF v_present = 0 AND v_absent = 0 AND pg_catalog.jsonb_array_length(v_subjects) = 0 THEN
      DELETE FROM public.historical_academic_summaries AS summary
      WHERE summary.school_id = v_school
        AND summary.student_id = v_student
        AND summary.academic_year_id = v_year
        AND summary.term_id = v_term
        AND summary.assessment_id = v_assessment;

      IF FOUND THEN
        v_deleted_summaries := v_deleted_summaries + 1;
      END IF;
      CONTINUE;
    END IF;

    INSERT INTO public.historical_academic_summaries (
      school_id,
      student_id,
      class_id,
      academic_year_id,
      term_id,
      assessment_id,
      present_count,
      absent_count,
      notes,
      created_by,
      updated_by
    ) VALUES (
      v_school,
      v_student,
      v_class,
      v_year,
      v_term,
      v_assessment,
      v_present,
      v_absent,
      v_notes,
      v_caller_id,
      v_caller_id
    )
    ON CONFLICT (school_id, student_id, academic_year_id, term_id, assessment_id)
    DO UPDATE SET
      class_id = EXCLUDED.class_id,
      present_count = EXCLUDED.present_count,
      absent_count = EXCLUDED.absent_count,
      notes = EXCLUDED.notes,
      updated_by = v_caller_id,
      updated_at = now()
    RETURNING id INTO v_summary_id;

    v_saved_summaries := v_saved_summaries + 1;
    v_kept_subjects := ARRAY[]::uuid[];

    FOR v_subject IN
      SELECT value FROM pg_catalog.jsonb_array_elements(v_subjects)
    LOOP
      IF pg_catalog.jsonb_typeof(v_subject) <> 'object' THEN
        RAISE EXCEPTION 'Invalid subject score entry for %.', v_student_name
          USING ERRCODE = '22023';
      END IF;

      v_subject_text := nullif(btrim(coalesce(v_subject->>'subject_id', '')), '');
      IF v_subject_text IS NULL
         OR v_subject_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'One or more subject identifiers for % are invalid.', v_student_name
          USING ERRCODE = '22023';
      END IF;
      v_subject_id := v_subject_text::uuid;

      IF v_subject_id = ANY(v_kept_subjects) THEN
        RAISE EXCEPTION 'Duplicate subject entry for %.', v_student_name
          USING ERRCODE = '22023';
      END IF;

      SELECT btrim(subject.name)
        INTO v_subject_name
      FROM public.subjects AS subject
      WHERE subject.id = v_subject_id
        AND subject.school_id = v_school;

      IF v_subject_name IS NULL THEN
        RAISE EXCEPTION 'One or more subjects do not belong to this school.'
          USING ERRCODE = '42501';
      END IF;

      BEGIN
        v_score := nullif(btrim(v_subject->>'score'), '')::numeric;
        v_max := nullif(btrim(v_subject->>'maximum_marks'), '')::numeric;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Score and maximum marks for % (% ) must be valid numbers.', v_student_name, v_subject_name
          USING ERRCODE = '22023';
      END;

      IF v_score IS NULL OR v_max IS NULL OR v_max <= 0 OR v_score < 0 OR v_score > v_max THEN
        RAISE EXCEPTION 'Score for % in % must be between 0 and maximum marks.', v_student_name, v_subject_name
          USING ERRCODE = '22023';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.grade_records AS gr
        JOIN public.grades AS grade
          ON grade.id = gr.grade_id
        LEFT JOIN public.assessments AS grade_assessment
          ON grade_assessment.id = grade.assessment_id
        WHERE grade.school_id = v_school
          AND gr.school_id = v_school
          AND gr.student_id = v_student
          AND grade.academic_year_id = v_year
          AND grade.term_id = v_term
          AND grade.subject_id = v_subject_id
          AND lower(btrim(coalesce(grade.status::text, ''))) = 'submitted'
          AND (
            grade.assessment_id = v_assessment
            OR lower(btrim(coalesce(grade_assessment.name, ''))) = lower(v_assessment_name)
          )
      ) THEN
        RAISE EXCEPTION 'Submitted live T-HUB grades already exist for % in % (%).',
          v_student_name, v_subject_name, v_assessment_name
          USING ERRCODE = '23505';
      END IF;

      v_remarks := nullif(btrim(coalesce(v_subject->>'remarks', '')), '');

      INSERT INTO public.historical_subject_results (
        summary_id,
        school_id,
        student_id,
        academic_year_id,
        term_id,
        assessment_id,
        subject_id,
        score,
        maximum_marks,
        remarks,
        created_by,
        updated_by
      ) VALUES (
        v_summary_id,
        v_school,
        v_student,
        v_year,
        v_term,
        v_assessment,
        v_subject_id,
        v_score,
        v_max,
        v_remarks,
        v_caller_id,
        v_caller_id
      )
      ON CONFLICT (summary_id, subject_id)
      DO UPDATE SET
        score = EXCLUDED.score,
        maximum_marks = EXCLUDED.maximum_marks,
        remarks = EXCLUDED.remarks,
        updated_by = v_caller_id,
        updated_at = now();

      v_kept_subjects := array_append(v_kept_subjects, v_subject_id);
      v_saved_subjects := v_saved_subjects + 1;
    END LOOP;

    DELETE FROM public.historical_subject_results AS existing
    WHERE existing.summary_id = v_summary_id
      AND NOT (existing.subject_id = ANY(v_kept_subjects));
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'saved_summaries', v_saved_summaries,
    'deleted_summaries', v_deleted_summaries,
    'saved_subjects', v_saved_subjects
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.delete_historical_academic_summary(p_summary_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_caller_role text;
  v_caller_status text;
  v_caller_school uuid;
  v_is_super_admin boolean := false;
  v_summary public.historical_academic_summaries%ROWTYPE;
  v_year_status text;
BEGIN
  IF v_caller_id IS NULL OR NOT (SELECT private.is_active_authenticated_user()) THEN
    RAISE EXCEPTION 'An active signed-in account is required to remove historical records.'
      USING ERRCODE = '42501';
  END IF;

  IF p_summary_id IS NULL THEN
    RAISE EXCEPTION 'Choose a valid historical summary.'
      USING ERRCODE = '22023';
  END IF;

  v_is_super_admin := coalesce((SELECT public.is_super_admin()), false);

  SELECT
    lower(btrim(coalesce(profile.role::text, ''))),
    lower(btrim(coalesce(profile.status::text, ''))),
    profile.school_id
  INTO v_caller_role, v_caller_status, v_caller_school
  FROM public.profiles AS profile
  WHERE profile.id = v_caller_id;

  IF NOT v_is_super_admin AND (
    v_caller_role <> 'admin'
    OR v_caller_status <> 'active'
    OR v_caller_school IS NULL
  ) THEN
    RAISE EXCEPTION 'Only active school administrators can remove historical academic records.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_summary
  FROM public.historical_academic_summaries AS summary
  WHERE summary.id = p_summary_id;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF NOT v_is_super_admin AND v_summary.school_id IS DISTINCT FROM v_caller_school THEN
    RAISE EXCEPTION 'You can only manage historical records for your own school.'
      USING ERRCODE = '42501';
  END IF;

  IF public.is_school_active(v_summary.school_id) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'This school is inactive. Historical records cannot be changed until the school is reactivated.'
      USING ERRCODE = '42501';
  END IF;

  SELECT lower(btrim(coalesce(ay.status::text, '')))
    INTO v_year_status
  FROM public.academic_years AS ay
  WHERE ay.id = v_summary.academic_year_id;

  IF coalesce(v_year_status, '') <> 'active' THEN
    RAISE EXCEPTION 'Historical records can only be removed for the active academic year.'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.historical_academic_summaries AS summary
  WHERE summary.id = p_summary_id;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_historical_academic_batch(jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_historical_academic_batch(jsonb)
  TO authenticated;

REVOKE ALL ON FUNCTION public.delete_historical_academic_summary(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_historical_academic_summary(uuid)
  TO authenticated;

-- Audit triggers for historical academic records (never emit student/parent notifications).
CREATE OR REPLACE FUNCTION private.audit_historical_academic_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row public.historical_academic_summaries%ROWTYPE;
  v_actor_id uuid;
  v_actor_display_name text;
  v_actor_role text;
  v_action text;
  v_description text;
BEGIN
  IF to_regclass('public.audit_logs') IS NULL THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF pg_catalog.pg_trigger_depth() > 1 THEN
      RETURN NULL;
    END IF;
    v_row := OLD;
    v_action := 'DELETE';
    v_actor_id := coalesce((SELECT auth.uid()), OLD.updated_by, OLD.created_by);
    v_description := 'Removed historical period summary';
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.present_count IS NOT DISTINCT FROM NEW.present_count
       AND OLD.absent_count IS NOT DISTINCT FROM NEW.absent_count
       AND OLD.class_id IS NOT DISTINCT FROM NEW.class_id
       AND OLD.notes IS NOT DISTINCT FROM NEW.notes THEN
      RETURN NULL;
    END IF;
    v_row := NEW;
    v_action := 'UPDATE';
    v_actor_id := coalesce((SELECT auth.uid()), NEW.updated_by, NEW.created_by);
    v_description := 'Updated historical period summary';
  ELSE
    v_row := NEW;
    v_action := 'INSERT';
    v_actor_id := coalesce((SELECT auth.uid()), NEW.created_by);
    v_description := 'Saved historical period summary';
  END IF;

  IF v_row.school_id IS NULL OR v_row.id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    nullif(btrim(profile.full_name), ''),
    nullif(lower(btrim(coalesce(profile.role::text, ''))), '')
  INTO v_actor_display_name, v_actor_role
  FROM public.profiles AS profile
  WHERE profile.id = v_actor_id;

  INSERT INTO public.audit_logs (
    school_id,
    actor_id,
    actor_display_name,
    actor_role,
    action,
    module,
    entity_table,
    entity_id,
    description,
    metadata
  ) VALUES (
    v_row.school_id,
    v_actor_id,
    coalesce(v_actor_display_name, 'System process'),
    coalesce(v_actor_role, 'admin'),
    v_action,
    'Reports',
    'historical_academic_summaries',
    v_row.id::text,
    v_description,
    pg_catalog.jsonb_build_object(
      'source', 'database_trigger',
      'student_id', v_row.student_id,
      'class_id', v_row.class_id,
      'academic_year_id', v_row.academic_year_id,
      'term_id', v_row.term_id,
      'assessment_id', v_row.assessment_id,
      'present_count', v_row.present_count,
      'absent_count', v_row.absent_count
    )
  );

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.audit_historical_subject_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row public.historical_subject_results%ROWTYPE;
  v_actor_id uuid;
  v_actor_display_name text;
  v_actor_role text;
  v_action text;
  v_description text;
BEGIN
  IF to_regclass('public.audit_logs') IS NULL THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF pg_catalog.pg_trigger_depth() > 1 THEN
      RETURN NULL;
    END IF;
    v_row := OLD;
    v_action := 'DELETE';
    v_actor_id := coalesce((SELECT auth.uid()), OLD.updated_by, OLD.created_by);
    v_description := 'Removed historical subject score';
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.score IS NOT DISTINCT FROM NEW.score
       AND OLD.maximum_marks IS NOT DISTINCT FROM NEW.maximum_marks
       AND OLD.remarks IS NOT DISTINCT FROM NEW.remarks THEN
      RETURN NULL;
    END IF;
    v_row := NEW;
    v_action := 'UPDATE';
    v_actor_id := coalesce((SELECT auth.uid()), NEW.updated_by, NEW.created_by);
    v_description := 'Updated historical subject score';
  ELSE
    v_row := NEW;
    v_action := 'INSERT';
    v_actor_id := coalesce((SELECT auth.uid()), NEW.created_by);
    v_description := 'Saved historical subject score';
  END IF;

  IF v_row.school_id IS NULL OR v_row.id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    nullif(btrim(profile.full_name), ''),
    nullif(lower(btrim(coalesce(profile.role::text, ''))), '')
  INTO v_actor_display_name, v_actor_role
  FROM public.profiles AS profile
  WHERE profile.id = v_actor_id;

  INSERT INTO public.audit_logs (
    school_id,
    actor_id,
    actor_display_name,
    actor_role,
    action,
    module,
    entity_table,
    entity_id,
    description,
    metadata
  ) VALUES (
    v_row.school_id,
    v_actor_id,
    coalesce(v_actor_display_name, 'System process'),
    coalesce(v_actor_role, 'admin'),
    v_action,
    'Reports',
    'historical_subject_results',
    v_row.id::text,
    v_description,
    pg_catalog.jsonb_build_object(
      'source', 'database_trigger',
      'summary_id', v_row.summary_id,
      'student_id', v_row.student_id,
      'academic_year_id', v_row.academic_year_id,
      'term_id', v_row.term_id,
      'assessment_id', v_row.assessment_id,
      'subject_id', v_row.subject_id
    )
  );

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.audit_historical_academic_event()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.audit_historical_subject_event()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_historical_academic_summaries_change
  ON public.historical_academic_summaries;
CREATE TRIGGER audit_historical_academic_summaries_change
  AFTER INSERT OR UPDATE OR DELETE ON public.historical_academic_summaries
  FOR EACH ROW
  EXECUTE FUNCTION private.audit_historical_academic_event();

DROP TRIGGER IF EXISTS audit_historical_subject_results_change
  ON public.historical_subject_results;
CREATE TRIGGER audit_historical_subject_results_change
  AFTER INSERT OR UPDATE OR DELETE ON public.historical_subject_results
  FOR EACH ROW
  EXECUTE FUNCTION private.audit_historical_subject_event();

DO $migration$
DECLARE
  v_table_name text;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    FOREACH v_table_name IN ARRAY ARRAY[
      'historical_academic_summaries',
      'historical_subject_results'
    ]
    LOOP
      IF to_regclass(format('public.%I', v_table_name)) IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_publication_tables AS publication_table
          WHERE publication_table.pubname = 'supabase_realtime'
            AND publication_table.schemaname = 'public'
            AND publication_table.tablename = v_table_name
        ) THEN
        EXECUTE format(
          'ALTER PUBLICATION %I ADD TABLE public.%I',
          'supabase_realtime',
          v_table_name
        );
      END IF;
    END LOOP;
  END IF;
END;
$migration$;
