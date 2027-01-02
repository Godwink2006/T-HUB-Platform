-- Pre-transfer clearance check RPC so authorized transfer admins / accountants
-- see outstanding library books, unpaid fees, drafted grade/attendance sheets,
-- published report cards, active parent links, and active transfer codes before issuing a transfer code.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_student_transfer_clearance(
  p_source_enrollment_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_actor_id uuid := (SELECT auth.uid());
  v_school_id uuid;
  v_student_id uuid;
  v_class_id uuid;
  v_active_year_id uuid;
  v_active_term_id uuid;
  v_active_year_count bigint;
  v_active_term_count bigint;
  v_student_name text;
  v_student_code text;
  v_class_name text;
  v_year_label text;
  v_term_name text;
  v_unpaid_fee_count integer := 0;
  v_outstanding_balance numeric := 0;
  v_currency_code text := '';
  v_unreturned_book_count integer := 0;
  v_overdue_book_count integer := 0;
  v_sample_books text[] := ARRAY[]::text[];
  v_draft_grade_count integer := 0;
  v_submitted_grade_record_count integer := 0;
  v_draft_attendance_count integer := 0;
  v_report_card_count integer := 0;
  v_linked_parent_count integer := 0;
  v_linked_parent_names text[] := ARRAY[]::text[];
  v_has_unused_transfer_code boolean := false;
  v_unused_code_expires_at timestamptz;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Sign in as a school administrator or accountant to review transfer clearance.';
  END IF;

  IF NOT public.is_active_user()
     OR NOT (public.is_admin() OR public.is_accountant()) THEN
    RAISE EXCEPTION 'Only an active school administrator or accountant can generate a transfer code.';
  END IF;

  v_school_id := public.get_user_school_id();
  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'Your account is not linked to a school.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.schools AS s
    WHERE s.id = v_school_id
      AND lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
  ) THEN
    RAISE EXCEPTION 'Your school must be active to issue a student transfer code.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.student_transfer_admins AS transfer_admin
    WHERE transfer_admin.user_id = v_actor_id
      AND transfer_admin.school_id = v_school_id
  ) THEN
    RAISE EXCEPTION 'Your account is not authorized to generate transfer codes for this school.';
  END IF;

  SELECT count(*), (array_agg(year.id))[1], max(nullif(pg_catalog.btrim(year.year_label), ''))
    INTO v_active_year_count, v_active_year_id, v_year_label
  FROM public.academic_years AS year
  WHERE year.school_id = v_school_id
    AND lower(pg_catalog.btrim(coalesce(year.status::text, ''))) = 'active';

  IF v_active_year_count <> 1 THEN
    RAISE EXCEPTION 'The sending school must have exactly one active academic year.';
  END IF;

  SELECT count(*), (array_agg(term.id))[1], max(nullif(pg_catalog.btrim(term.name), ''))
    INTO v_active_term_count, v_active_term_id, v_term_name
  FROM public.terms AS term
  WHERE term.school_id = v_school_id
    AND term.academic_year_id = v_active_year_id
    AND lower(pg_catalog.btrim(coalesce(term.status::text, ''))) = 'active';

  IF v_active_term_count <> 1 THEN
    RAISE EXCEPTION 'The active academic year must have exactly one active term.';
  END IF;

  SELECT
    enrollment.student_id,
    enrollment.class_id,
    coalesce(
      nullif(pg_catalog.btrim(student_profile.full_name), ''),
      nullif(pg_catalog.btrim(enrollment.student_name_snapshot), ''),
      nullif(pg_catalog.btrim(student_row.student_id), ''),
      'Student'
    ),
    coalesce(
      nullif(pg_catalog.btrim(student_row.student_id), ''),
      nullif(pg_catalog.btrim(enrollment.student_code_snapshot), '')
    ),
    nullif(pg_catalog.btrim(class_row.name), '')
  INTO v_student_id, v_class_id, v_student_name, v_student_code, v_class_name
  FROM public.student_enrollments AS enrollment
  JOIN public.profiles AS student_profile
    ON student_profile.id = enrollment.student_id
   AND student_profile.school_id = enrollment.school_id
  LEFT JOIN public.students AS student_row
    ON student_row.id = enrollment.student_id
   AND student_row.school_id = enrollment.school_id
  LEFT JOIN public.classes AS class_row
    ON class_row.id = enrollment.class_id
   AND class_row.school_id = enrollment.school_id
  WHERE enrollment.id = p_source_enrollment_id
    AND enrollment.school_id = v_school_id
    AND enrollment.academic_year_id = v_active_year_id
    AND enrollment.term_id = v_active_term_id
    AND lower(pg_catalog.btrim(coalesce(enrollment.enrollment_status, 'normal')))
        NOT IN ('transferred', 'transfered', 'graduated');

  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'The selected student must have an eligible enrollment in the active academic year and term.';
  END IF;

  -- Finance: unpaid or partial balances across this school
  SELECT
    count(*)::integer,
    coalesce(sum(coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0))), 0)::numeric,
    coalesce(
      max(
        coalesce(
          nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(sf.currency_code, ''))), ''),
          nullif(pg_catalog.upper(pg_catalog.btrim(coalesce(fs.currency_code, ''))), ''),
          ''
        )
      ),
      ''
    )
  INTO v_unpaid_fee_count, v_outstanding_balance, v_currency_code
  FROM public.student_fees AS sf
  LEFT JOIN public.fee_structures AS fs
    ON fs.id = sf.fee_structure_id
  WHERE sf.school_id = v_school_id
    AND sf.student_id = v_student_id
    AND lower(pg_catalog.btrim(coalesce(sf.status::text, ''))) IN ('unpaid', 'partial')
    AND coalesce(sf.balance, sf.total_fees - coalesce(sf.total_paid, 0)) > 0;

  -- Library: unreturned & overdue borrowed books
  SELECT
    count(*)::integer,
    count(*) FILTER (WHERE bb.due_date IS NOT NULL AND bb.due_date::date < CURRENT_DATE)::integer,
    coalesce(
      (
        array_agg(coalesce(nullif(pg_catalog.btrim(b.title), ''), 'Library Book') ORDER BY bb.due_date ASC NULLS LAST)
      )[1:3],
      ARRAY[]::text[]
    )
  INTO v_unreturned_book_count, v_overdue_book_count, v_sample_books
  FROM public.book_borrowings AS bb
  LEFT JOIN public.books AS b
    ON b.id = bb.book_id
   AND b.school_id = bb.school_id
  WHERE bb.school_id = v_school_id
    AND bb.borrower_id = v_student_id
    AND lower(pg_catalog.btrim(coalesce(bb.status, ''))) = 'borrowed';

  -- Grades: drafted sheets affecting the student/class and submitted scores in active year
  SELECT count(DISTINCT g.id)::integer
  INTO v_draft_grade_count
  FROM public.grades AS g
  WHERE g.school_id = v_school_id
    AND g.academic_year_id = v_active_year_id
    AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'drafted'
    AND (
      (v_class_id IS NOT NULL AND g.class_id = v_class_id)
      OR EXISTS (
        SELECT 1
        FROM public.grade_records AS gr
        WHERE gr.grade_id = g.id
          AND gr.student_id = v_student_id
      )
    );

  SELECT count(*)::integer
  INTO v_submitted_grade_record_count
  FROM public.grade_records AS gr
  JOIN public.grades AS g
    ON g.id = gr.grade_id
  WHERE g.school_id = v_school_id
    AND g.academic_year_id = v_active_year_id
    AND gr.student_id = v_student_id
    AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'submitted';

  -- Attendance: drafted sessions affecting the student or class in active year
  SELECT count(DISTINCT att.id)::integer
  INTO v_draft_attendance_count
  FROM public.attendance AS att
  WHERE att.school_id = v_school_id
    AND att.academic_year_id = v_active_year_id
    AND lower(pg_catalog.btrim(coalesce(att.status, ''))) = 'drafted'
    AND (
      (v_class_id IS NOT NULL AND att.class_id = v_class_id)
      OR EXISTS (
        SELECT 1
        FROM public.attendance_records AS ar
        WHERE ar.attendance_id = att.id
          AND ar.school_id = v_school_id
          AND ar.student_id = v_student_id
      )
    );

  -- Report cards / grade sheets published in active year
  IF to_regclass('public.student_report_cards') IS NOT NULL THEN
    SELECT count(*)::integer
    INTO v_report_card_count
    FROM public.student_report_cards AS src
    WHERE src.school_id = v_school_id
      AND src.student_id = v_student_id
      AND src.academic_year_id = v_active_year_id;
  END IF;

  -- Parents: active parent portal links in this school (so they can be unlinked before transfer)
  SELECT
    count(*)::integer,
    coalesce(
      (
        array_agg(
          coalesce(
            nullif(pg_catalog.btrim(p.full_name), ''),
            nullif(pg_catalog.btrim(psl.relationship), ''),
            'Parent Account'
          )
          || CASE
               WHEN nullif(pg_catalog.btrim(p.full_name), '') IS NOT NULL
                AND nullif(pg_catalog.btrim(psl.relationship), '') IS NOT NULL
               THEN ' (' || pg_catalog.btrim(psl.relationship) || ')'
               ELSE ''
             END
          ORDER BY psl.created_at ASC NULLS LAST
        )
      )[1:3],
      ARRAY[]::text[]
    )
  INTO v_linked_parent_count, v_linked_parent_names
  FROM public.parent_student_links AS psl
  LEFT JOIN public.profiles AS p
    ON p.id = psl.parent_user_id
  WHERE psl.school_id = v_school_id
    AND psl.student_id = v_student_id
    AND lower(pg_catalog.btrim(coalesce(psl.status, ''))) = 'active';

  -- Active unused transfer code already issued for this student
  SELECT
    true,
    transfer.code_expires_at
  INTO v_has_unused_transfer_code, v_unused_code_expires_at
  FROM public.student_transfers AS transfer
  WHERE transfer.source_school_id = v_school_id
    AND transfer.source_student_id = v_student_id
    AND transfer.status = 'code_issued'
    AND transfer.code_expires_at > now()
  ORDER BY transfer.created_at DESC
  LIMIT 1;

  RETURN pg_catalog.jsonb_build_object(
    'student_id', v_student_id,
    'student_name', coalesce(v_student_name, 'Student'),
    'student_code', coalesce(v_student_code, ''),
    'class_name', coalesce(v_class_name, ''),
    'year_label', coalesce(v_year_label, ''),
    'term_name', coalesce(v_term_name, ''),
    'unpaid_fee_count', coalesce(v_unpaid_fee_count, 0),
    'outstanding_balance', coalesce(v_outstanding_balance, 0),
    'currency_code', coalesce(v_currency_code, ''),
    'unreturned_book_count', coalesce(v_unreturned_book_count, 0),
    'overdue_book_count', coalesce(v_overdue_book_count, 0),
    'sample_book_titles', to_jsonb(coalesce(v_sample_books, ARRAY[]::text[])),
    'draft_grade_count', coalesce(v_draft_grade_count, 0),
    'submitted_grade_record_count', coalesce(v_submitted_grade_record_count, 0),
    'draft_attendance_count', coalesce(v_draft_attendance_count, 0),
    'report_card_count', coalesce(v_report_card_count, 0),
    'linked_parent_count', coalesce(v_linked_parent_count, 0),
    'linked_parent_names', to_jsonb(coalesce(v_linked_parent_names, ARRAY[]::text[])),
    'has_unused_transfer_code', coalesce(v_has_unused_transfer_code, false),
    'unused_code_expires_at', v_unused_code_expires_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_student_transfer_clearance(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_transfer_clearance(uuid)
  TO authenticated;

COMMIT;
