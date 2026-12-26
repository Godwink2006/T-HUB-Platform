-- Production schema, RLS policies, publishing RPC, notifications, audit logs,
-- and realtime support for student report cards and grade sheets.

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.student_report_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  class_id uuid NOT NULL REFERENCES public.classes(id),
  academic_year_id uuid NOT NULL REFERENCES public.academic_years(id),
  term_id uuid REFERENCES public.terms(id),
  assessment_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  report_type text NOT NULL CHECK (report_type IN ('grade_sheet', 'report_card')),
  enrollment_status text,
  report_data jsonb NOT NULL CHECK (jsonb_typeof(report_data) = 'object'),
  scope_key text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  generated_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz NOT NULL DEFAULT now(),
  sent_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  UNIQUE (school_id, student_id, academic_year_id, scope_key, version)
);

CREATE INDEX IF NOT EXISTS student_report_cards_student_year_idx
  ON public.student_report_cards (school_id, student_id, academic_year_id, sent_at DESC);

CREATE INDEX IF NOT EXISTS student_report_cards_scope_idx
  ON public.student_report_cards (school_id, academic_year_id, scope_key, version DESC);

CREATE INDEX IF NOT EXISTS student_report_cards_student_sent_idx
  ON public.student_report_cards (student_id, sent_at DESC);

ALTER TABLE public.student_report_cards ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.student_report_cards FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.student_report_cards TO authenticated;
GRANT ALL ON TABLE public.student_report_cards TO service_role;

DROP POLICY IF EXISTS "active_user_guard" ON public.student_report_cards;
CREATE POLICY "active_user_guard"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING ((SELECT private.is_active_authenticated_user()))
  WITH CHECK ((SELECT private.is_active_authenticated_user()));

DROP POLICY IF EXISTS "student_librarian_premium_student_report_cards"
  ON public.student_report_cards;
CREATE POLICY "student_librarian_premium_student_report_cards"
  ON public.student_report_cards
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

DROP POLICY IF EXISTS "parent_portal_read_only_student_report_cards_insert"
  ON public.student_report_cards;
CREATE POLICY "parent_portal_read_only_student_report_cards_insert"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "parent_portal_read_only_student_report_cards_update"
  ON public.student_report_cards;
CREATE POLICY "parent_portal_read_only_student_report_cards_update"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (COALESCE((SELECT private.current_profile_role()) <> 'parent', true))
  WITH CHECK (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "parent_portal_read_only_student_report_cards_delete"
  ON public.student_report_cards;
CREATE POLICY "parent_portal_read_only_student_report_cards_delete"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (COALESCE((SELECT private.current_profile_role()) <> 'parent', true));

DROP POLICY IF EXISTS "tenant_active_guard_insert" ON public.student_report_cards;
CREATE POLICY "tenant_active_guard_insert"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_school_active(school_id));

DROP POLICY IF EXISTS "tenant_active_guard_update" ON public.student_report_cards;
CREATE POLICY "tenant_active_guard_update"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.is_school_active(school_id))
  WITH CHECK (public.is_school_active(school_id));

DROP POLICY IF EXISTS "tenant_active_guard_delete" ON public.student_report_cards;
CREATE POLICY "tenant_active_guard_delete"
  ON public.student_report_cards
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (public.is_school_active(school_id));

DROP POLICY IF EXISTS "student_report_cards_select_authenticated"
  ON public.student_report_cards;
CREATE POLICY "student_report_cards_select_authenticated"
  ON public.student_report_cards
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
          AND link.student_id = student_report_cards.student_id
          AND link.school_id = student_report_cards.school_id
          AND link.status = 'active'
      )
    )
  );

DROP FUNCTION IF EXISTS public.publish_student_report_card(jsonb);

CREATE OR REPLACE FUNCTION public.publish_student_report_card(p_report jsonb)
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
  v_student_text text;
  v_class_text text;
  v_year_text text;
  v_term_text text;
  v_school uuid;
  v_student uuid;
  v_class uuid;
  v_year uuid;
  v_term uuid;
  v_type text;
  v_enrollment_status text;
  v_data jsonb;
  v_raw_selection jsonb;
  v_selection jsonb;
  v_assessment_text text;
  v_assessments uuid[] := ARRAY[]::uuid[];
  v_valid_assessment_count integer := 0;
  v_scope text;
  v_generated_at timestamptz := now();
  v_previous public.student_report_cards%ROWTYPE;
  v_id uuid;
  v_version integer;
  v_sent_at timestamptz;
BEGIN
  IF v_caller_id IS NULL OR NOT (SELECT private.is_active_authenticated_user()) THEN
    RAISE EXCEPTION 'An active signed-in account is required to send report cards.'
      USING ERRCODE = '42501';
  END IF;

  IF p_report IS NULL OR pg_catalog.jsonb_typeof(p_report) <> 'object' THEN
    RAISE EXCEPTION 'The report snapshot is incomplete.'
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
    RAISE EXCEPTION 'Only active school administrators can send report cards.'
      USING ERRCODE = '42501';
  END IF;

  v_school_text := nullif(btrim(coalesce(p_report->>'school_id', '')), '');
  v_student_text := nullif(btrim(coalesce(p_report->>'student_id', '')), '');
  v_class_text := nullif(btrim(coalesce(p_report->>'class_id', '')), '');
  v_year_text := nullif(btrim(coalesce(p_report->>'academic_year_id', '')), '');
  v_term_text := nullif(btrim(coalesce(p_report->>'term_id', '')), '');

  IF v_school_text IS NULL
     OR v_student_text IS NULL
     OR v_class_text IS NULL
     OR v_year_text IS NULL
     OR v_school_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_student_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_class_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR v_year_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR (v_term_text IS NOT NULL
         AND v_term_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'The report snapshot has missing or invalid identifiers.'
      USING ERRCODE = '22023';
  END IF;

  v_school := v_school_text::uuid;
  v_student := v_student_text::uuid;
  v_class := v_class_text::uuid;
  v_year := v_year_text::uuid;
  v_term := CASE WHEN v_term_text IS NOT NULL THEN v_term_text::uuid ELSE NULL END;

  IF NOT v_is_super_admin AND v_school IS DISTINCT FROM v_caller_school THEN
    RAISE EXCEPTION 'You can only send report cards for your own school.'
      USING ERRCODE = '42501';
  END IF;

  IF public.is_school_active(v_school) IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'This school is inactive. Report cards cannot be sent until the school is reactivated.'
      USING ERRCODE = '42501';
  END IF;

  v_type := nullif(btrim(coalesce(p_report->>'report_type', '')), '');
  v_data := p_report->'report_data';
  v_enrollment_status := nullif(btrim(coalesce(p_report->>'enrollment_status', '')), '');

  IF v_type IS NULL
     OR v_type NOT IN ('grade_sheet', 'report_card')
     OR v_data IS NULL
     OR pg_catalog.jsonb_typeof(v_data) <> 'object' THEN
    RAISE EXCEPTION 'The report snapshot is incomplete.'
      USING ERRCODE = '22023';
  END IF;

  v_raw_selection := p_report->'assessment_selection';
  IF v_raw_selection IS NULL OR pg_catalog.jsonb_typeof(v_raw_selection) = 'null' THEN
    v_selection := '[]'::jsonb;
  ELSIF pg_catalog.jsonb_typeof(v_raw_selection) = 'array' THEN
    v_selection := v_raw_selection;
  ELSIF pg_catalog.jsonb_typeof(v_raw_selection) = 'string' THEN
    IF nullif(btrim(p_report->>'assessment_selection'), '') IS NULL THEN
      v_selection := '[]'::jsonb;
    ELSE
      BEGIN
        v_selection := (p_report->>'assessment_selection')::jsonb;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'The selected assessment filter is invalid.'
          USING ERRCODE = '22023';
      END;
    END IF;
  ELSE
    RAISE EXCEPTION 'The selected assessment filter is invalid.'
      USING ERRCODE = '22023';
  END IF;

  IF pg_catalog.jsonb_typeof(v_selection) <> 'array' THEN
    RAISE EXCEPTION 'The selected assessment filter is invalid.'
      USING ERRCODE = '22023';
  END IF;

  FOR v_assessment_text IN
    SELECT items.item
    FROM pg_catalog.jsonb_array_elements_text(v_selection) AS items(item)
  LOOP
    IF v_assessment_text IS NULL
       OR btrim(v_assessment_text) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'One or more assessment identifiers are invalid.'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT coalesce(array_agg(DISTINCT btrim(items.item)::uuid ORDER BY btrim(items.item)::uuid), ARRAY[]::uuid[])
    INTO v_assessments
  FROM pg_catalog.jsonb_array_elements_text(v_selection) AS items(item);

  IF v_type = 'grade_sheet' AND cardinality(v_assessments) = 0 THEN
    RAISE EXCEPTION 'A Grade Sheet requires an assessment selection.'
      USING ERRCODE = '22023';
  END IF;

  IF v_type = 'report_card' AND cardinality(v_assessments) <> 0 THEN
    RAISE EXCEPTION 'A Report Card must cover a semester or academic year.'
      USING ERRCODE = '22023';
  END IF;

  -- Verify all referenced entities belong to the target school.
  IF NOT EXISTS (
    SELECT 1
    FROM public.students AS student
    WHERE student.id = v_student
      AND student.school_id = v_school
  ) THEN
    RAISE EXCEPTION 'That student does not belong to this school.'
      USING ERRCODE = '42501';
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
    FROM public.academic_years AS academic_year
    WHERE academic_year.id = v_year
      AND academic_year.school_id = v_school
  ) THEN
    RAISE EXCEPTION 'That academic year does not belong to this school.'
      USING ERRCODE = '42501';
  END IF;

  IF v_term IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.terms AS term
    WHERE term.id = v_term
      AND term.school_id = v_school
      AND term.academic_year_id = v_year
  ) THEN
    RAISE EXCEPTION 'That semester does not belong to the selected school year.'
      USING ERRCODE = '42501';
  END IF;

  IF cardinality(v_assessments) > 0 THEN
    SELECT count(*)::integer
      INTO v_valid_assessment_count
    FROM public.assessments AS assessment
    WHERE assessment.school_id = v_school
      AND assessment.id = ANY(v_assessments);

    IF v_valid_assessment_count <> cardinality(v_assessments) THEN
      RAISE EXCEPTION 'One or more selected assessments do not belong to this school.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF nullif(btrim(coalesce(p_report->>'generated_at', '')), '') IS NOT NULL THEN
    BEGIN
      v_generated_at := (p_report->>'generated_at')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      v_generated_at := now();
    END;
  END IF;

  v_scope := concat_ws(
    '|',
    v_type,
    v_class::text,
    coalesce(v_term::text, 'all-terms'),
    array_to_string(v_assessments, ',')
  );

  -- Serialize publications for the same report scope.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      concat_ws('|', v_school::text, v_student::text, v_year::text, v_scope),
      0
    )
  );

  SELECT *
    INTO v_previous
  FROM public.student_report_cards
  WHERE school_id = v_school
    AND student_id = v_student
    AND academic_year_id = v_year
    AND scope_key = v_scope
  ORDER BY version DESC
  LIMIT 1;

  -- Re-sending an unchanged snapshot returns the existing version without re-notifying.
  IF FOUND
     AND v_previous.report_data = v_data
     AND nullif(btrim(coalesce(v_previous.enrollment_status, '')), '') IS NOT DISTINCT FROM v_enrollment_status THEN
    RETURN pg_catalog.jsonb_build_object(
      'id', v_previous.id,
      'version', v_previous.version,
      'already_sent', true,
      'report_type', v_previous.report_type,
      'sent_at', v_previous.sent_at
    );
  END IF;

  v_version := coalesce(v_previous.version, 0) + 1;

  INSERT INTO public.student_report_cards (
    school_id,
    student_id,
    class_id,
    academic_year_id,
    term_id,
    assessment_ids,
    report_type,
    enrollment_status,
    report_data,
    scope_key,
    version,
    generated_at,
    sent_by
  ) VALUES (
    v_school,
    v_student,
    v_class,
    v_year,
    v_term,
    v_assessments,
    v_type,
    v_enrollment_status,
    v_data,
    v_scope,
    v_version,
    v_generated_at,
    v_caller_id
  )
  RETURNING id, sent_at INTO v_id, v_sent_at;

  RETURN pg_catalog.jsonb_build_object(
    'id', v_id,
    'version', v_version,
    'already_sent', false,
    'report_type', v_type,
    'sent_at', v_sent_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.publish_student_report_card(jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_student_report_card(jsonb)
  TO authenticated;

-- Notify the student (and active linked parents via the push webhook) without
-- including scores, marks, or averages in notification text.
CREATE OR REPLACE FUNCTION private.notify_student_report_card_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_label text;
  v_year_label text;
  v_term_label text;
  v_assessment_label text;
  v_period_summary text;
  v_title text;
  v_message text;
BEGIN
  IF NEW.student_id IS NULL OR NEW.school_id IS NULL THEN
    RETURN NULL;
  END IF;

  v_label := CASE WHEN NEW.report_type = 'grade_sheet' THEN 'Grade Sheet' ELSE 'Report Card' END;
  v_title := CASE WHEN NEW.report_type = 'grade_sheet' THEN 'Grade Sheet Sent' ELSE 'Report Card Sent' END;
  v_year_label := nullif(btrim(coalesce(NEW.report_data->'period'->>'year_label', '')), '');
  v_term_label := nullif(btrim(coalesce(NEW.report_data->'period'->>'term_label', '')), '');
  v_assessment_label := nullif(btrim(coalesce(NEW.report_data->'period'->>'assessment_label', '')), '');

  v_period_summary := nullif(
    concat_ws(' · ', v_year_label, v_term_label, v_assessment_label),
    ''
  );

  IF v_period_summary IS NOT NULL THEN
    v_message := pg_catalog.format(
      'Your %s for %s (Version %s) is now available.',
      v_label,
      v_period_summary,
      NEW.version
    );
  ELSE
    v_message := pg_catalog.format(
      'Your %s (Version %s) is now available.',
      v_label,
      NEW.version
    );
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.school_id,
    NEW.student_id,
    v_title,
    v_message,
    NEW.report_type,
    false
  );

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_student_report_card_published()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_report_cards_notify_published
  ON public.student_report_cards;
CREATE TRIGGER student_report_cards_notify_published
  AFTER INSERT ON public.student_report_cards
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_student_report_card_published();

DROP POLICY IF EXISTS "Only database events create report card notices"
  ON public.notifications;
CREATE POLICY "Only database events create report card notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(btrim(coalesce(type, ''))) NOT IN ('report_card', 'grade_sheet')
    OR pg_catalog.pg_trigger_depth() > 0
  );

-- Audit log trigger omitting student grades/marks snapshot payloads.
CREATE OR REPLACE FUNCTION private.audit_student_report_card_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_actor_id uuid;
  v_actor_display_name text;
  v_actor_role text;
  v_description text;
BEGIN
  IF NEW.school_id IS NULL OR NEW.id IS NULL THEN
    RETURN NULL;
  END IF;

  IF to_regclass('public.audit_logs') IS NULL THEN
    RETURN NULL;
  END IF;

  v_actor_id := coalesce(NEW.sent_by, (SELECT auth.uid()));

  SELECT
    nullif(btrim(profile.full_name), ''),
    nullif(lower(btrim(coalesce(profile.role::text, ''))), '')
  INTO v_actor_display_name, v_actor_role
  FROM public.profiles AS profile
  WHERE profile.id = v_actor_id;

  v_description := pg_catalog.format(
    'Sent %s (Version %s)',
    CASE WHEN NEW.report_type = 'grade_sheet' THEN 'grade sheet' ELSE 'report card' END,
    NEW.version
  );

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
    NEW.school_id,
    v_actor_id,
    coalesce(v_actor_display_name, 'System process'),
    coalesce(v_actor_role, 'admin'),
    'INSERT',
    'Reports',
    'student_report_cards',
    NEW.id::text,
    v_description,
    pg_catalog.jsonb_build_object(
      'source', 'database_trigger',
      'report_type', NEW.report_type,
      'student_id', NEW.student_id,
      'class_id', NEW.class_id,
      'academic_year_id', NEW.academic_year_id,
      'term_id', NEW.term_id,
      'version', NEW.version
    )
  );

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.audit_student_report_card_published()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_student_report_cards_published
  ON public.student_report_cards;
CREATE TRIGGER audit_student_report_cards_published
  AFTER INSERT ON public.student_report_cards
  FOR EACH ROW
  EXECUTE FUNCTION private.audit_student_report_card_published();

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication
    WHERE pubname = 'supabase_realtime'
  )
  AND to_regclass('public.student_report_cards') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication_tables AS publication_table
    WHERE publication_table.pubname = 'supabase_realtime'
      AND publication_table.schemaname = 'public'
      AND publication_table.tablename = 'student_report_cards'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.student_report_cards;
  END IF;
END;
$migration$;
