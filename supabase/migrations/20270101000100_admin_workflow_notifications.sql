-- Admin workflow notifications:
--   1. admin_submission_digest     : 1-per-sheet (or bulk batch) summary to active Admins when grades/attendance are submitted
--   2. subscription_expiry_warning : 7-day, 3-day, 1-day, expiry-day (0-day if no grace), & grace-period alerts before school lock
--   3. transfer_action_alert       : Outgoing code issued/expiring soon (<24h), receiving school preview initiated, or transfer accepted
--   4. term_readiness_reminder     : Assessment period / semester closing soon reminder showing classes missing submitted grades
--   5. parent_message_overdue_admin: Escalation alert to active Admins when any parent_message stays unanswered past 48h

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Private deduplication store shared across scheduled workflow jobs and trigger guards.
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_admin_notification(p_dedup_key text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
BEGIN
  IF p_dedup_key IS NULL OR pg_catalog.btrim(p_dedup_key) = '' THEN
    RETURN false;
  END IF;

  INSERT INTO private.notification_dispatch_log (dedup_key)
  VALUES (p_dedup_key)
  ON CONFLICT (dedup_key) DO NOTHING;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION private.claim_admin_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for Admin workflow digest triggers and scheduled scans.
CREATE INDEX IF NOT EXISTS grades_school_assessment_status_class_idx
  ON public.grades (school_id, assessment_id, status, class_id);

CREATE INDEX IF NOT EXISTS grades_school_term_status_class_idx
  ON public.grades (school_id, term_id, status, class_id);

CREATE INDEX IF NOT EXISTS subscriptions_school_created_idx
  ON public.subscriptions (school_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS student_transfers_live_expiry_idx
  ON public.student_transfers (status, code_expires_at)
  WHERE status = 'code_issued';

CREATE INDEX IF NOT EXISTS profiles_school_role_status_idx
  ON public.profiles (school_id, role, status);

-- Shared active-admin notifier with optional per-admin deduplication key.
CREATE OR REPLACE FUNCTION private.notify_active_school_admins(
  p_school_id uuid,
  p_title text,
  p_message text,
  p_type text,
  p_exclude_user_id uuid DEFAULT NULL,
  p_dedup_prefix text DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_admin record;
  v_inserted integer := 0;
  v_dedup_key text;
BEGIN
  IF p_school_id IS NULL THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.schools AS school
    WHERE school.id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
  ) THEN
    RETURN 0;
  END IF;

  FOR v_admin IN
    SELECT admin.id
    FROM public.profiles AS admin
    WHERE admin.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(admin.role, ''))) = 'admin'
      AND lower(pg_catalog.btrim(coalesce(admin.status, ''))) = 'active'
      AND (p_exclude_user_id IS NULL OR admin.id IS DISTINCT FROM p_exclude_user_id)
  LOOP
    IF p_dedup_prefix IS NOT NULL AND pg_catalog.btrim(p_dedup_prefix) <> '' THEN
      v_dedup_key := p_dedup_prefix || ':' || v_admin.id::text;
      IF NOT private.claim_admin_notification(v_dedup_key) THEN
        CONTINUE;
      END IF;
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      p_school_id,
      v_admin.id,
      p_title,
      pg_catalog.left(p_message, 240),
      p_type,
      false
    );
    v_inserted := v_inserted + 1;
  END LOOP;

  RETURN v_inserted;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_active_school_admins(uuid, text, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. Submitted Grade Sheet / Attendance Digest (`admin_submission_digest`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.emit_admin_sheet_digest(
  p_kind text,
  p_school_id uuid,
  p_actor_id uuid,
  p_sample_sheet_id uuid,
  p_sheet_count integer,
  p_exclude_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_actor_name text;
  v_class_name text;
  v_subject_name text;
  v_detail_label text;
  v_extra_label text;
  v_sheet_date date;
  v_student_count integer := 0;
  v_scope_label text;
  v_title text;
  v_message text;
  v_dedup_prefix text;
BEGIN
  IF p_school_id IS NULL OR p_sample_sheet_id IS NULL OR coalesce(p_sheet_count, 0) <= 0 THEN
    RETURN;
  END IF;

  IF p_actor_id IS NOT NULL THEN
    SELECT nullif(pg_catalog.btrim(profile.full_name), '')
      INTO v_actor_name
    FROM public.profiles AS profile
    WHERE profile.id = p_actor_id;
  END IF;
  v_actor_name := coalesce(v_actor_name, 'A teacher');

  IF p_kind = 'grade' THEN
    SELECT
      nullif(pg_catalog.btrim(class_row.name), ''),
      nullif(pg_catalog.btrim(subject_row.name), ''),
      nullif(pg_catalog.btrim(category_row.name), ''),
      nullif(pg_catalog.btrim(assessment_row.name), ''),
      (
        SELECT count(*)::integer
        FROM public.grade_records AS gr
        WHERE gr.grade_id = grade_row.id
      )
    INTO v_class_name, v_subject_name, v_detail_label, v_extra_label, v_student_count
    FROM public.grades AS grade_row
    LEFT JOIN public.classes AS class_row
      ON class_row.id = grade_row.class_id
     AND class_row.school_id = grade_row.school_id
    LEFT JOIN public.subjects AS subject_row
      ON subject_row.id = grade_row.subject_id
     AND subject_row.school_id = grade_row.school_id
    LEFT JOIN public.assessment_categories AS category_row
      ON category_row.id = grade_row.category_id
     AND category_row.school_id = grade_row.school_id
    LEFT JOIN public.assessments AS assessment_row
      ON assessment_row.id = grade_row.assessment_id
     AND assessment_row.school_id = grade_row.school_id
    WHERE grade_row.id = p_sample_sheet_id
      AND grade_row.school_id = p_school_id;

    v_scope_label := coalesce(
      nullif(pg_catalog.concat_ws(' · ', v_class_name, v_subject_name), ''),
      'class'
    );

    IF p_sheet_count = 1 THEN
      v_title := 'Grade Sheet Submitted for Review';
      v_message := pg_catalog.format(
        '%s submitted the %s grade sheet%s%s for review.',
        v_actor_name,
        v_scope_label,
        CASE
          WHEN nullif(pg_catalog.concat_ws(' · ', v_detail_label, v_extra_label), '') IS NOT NULL
            THEN ' (' || pg_catalog.concat_ws(' · ', v_detail_label, v_extra_label) || ')'
          ELSE ''
        END,
        CASE
          WHEN coalesce(v_student_count, 0) > 0
            THEN ' with ' || v_student_count::text || CASE WHEN v_student_count = 1 THEN ' student' ELSE ' students' END
          ELSE ''
        END
      );
    ELSE
      v_title := 'Grade Sheets Submitted for Review';
      v_message := pg_catalog.format(
        '%s submitted %s grade sheets for review (including %s).',
        v_actor_name,
        p_sheet_count,
        v_scope_label
      );
    END IF;
  ELSE
    SELECT
      nullif(pg_catalog.btrim(class_row.name), ''),
      nullif(pg_catalog.btrim(subject_row.name), ''),
      nullif(pg_catalog.btrim(period_row.name), ''),
      att_row.date,
      (
        SELECT count(*)::integer
        FROM public.attendance_records AS ar
        WHERE ar.attendance_id = att_row.id
          AND ar.school_id = att_row.school_id
      )
    INTO v_class_name, v_subject_name, v_detail_label, v_sheet_date, v_student_count
    FROM public.attendance AS att_row
    LEFT JOIN public.classes AS class_row
      ON class_row.id = att_row.class_id
     AND class_row.school_id = att_row.school_id
    LEFT JOIN public.subjects AS subject_row
      ON subject_row.id = att_row.subject_id
     AND subject_row.school_id = att_row.school_id
    LEFT JOIN public.periods AS period_row
      ON period_row.id = att_row.period_id
     AND period_row.school_id = att_row.school_id
    WHERE att_row.id = p_sample_sheet_id
      AND att_row.school_id = p_school_id;

    v_scope_label := coalesce(
      nullif(pg_catalog.concat_ws(' · ', v_class_name, v_subject_name), ''),
      'class'
    );

    IF p_sheet_count = 1 THEN
      v_title := 'Attendance Sheet Submitted for Review';
      v_message := pg_catalog.format(
        '%s submitted %s attendance for %s%s%s for review.',
        v_actor_name,
        v_scope_label,
        coalesce(v_sheet_date::text, 'today'),
        CASE WHEN v_detail_label IS NOT NULL THEN ' (' || v_detail_label || ')' ELSE '' END,
        CASE
          WHEN coalesce(v_student_count, 0) > 0
            THEN ' — ' || v_student_count::text || CASE WHEN v_student_count = 1 THEN ' student' ELSE ' students' END
          ELSE ''
        END
      );
    ELSE
      v_title := 'Attendance Sheets Submitted for Review';
      v_message := pg_catalog.format(
        '%s submitted %s attendance sheets for review (including %s).',
        v_actor_name,
        p_sheet_count,
        v_scope_label
      );
    END IF;
  END IF;

  v_dedup_prefix := pg_catalog.format(
    'admin_digest:%s:%s:xact:%s',
    p_kind,
    p_sample_sheet_id::text,
    pg_catalog.pg_current_xact_id()::text
  );

  PERFORM private.notify_active_school_admins(
    p_school_id,
    v_title,
    v_message,
    'admin_submission_digest',
    p_exclude_user_id,
    v_dedup_prefix
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.emit_admin_sheet_digest(text, uuid, uuid, uuid, integer, uuid)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.notify_admins_grade_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_group record;
BEGIN
  FOR v_group IN
    SELECT
      g.school_id,
      coalesce(v_caller_id, g.created_by) AS actor_id,
      count(*)::integer AS sheet_count,
      min(g.id::text)::uuid AS sample_sheet_id
    FROM inserted_rows AS g
    WHERE g.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'submitted'
    GROUP BY g.school_id, coalesce(v_caller_id, g.created_by)
  LOOP
    PERFORM private.emit_admin_sheet_digest(
      'grade',
      v_group.school_id,
      v_group.actor_id,
      v_group.sample_sheet_id,
      v_group.sheet_count,
      v_caller_id
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_admins_grade_update_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_group record;
BEGIN
  FOR v_group IN
    SELECT
      n.school_id,
      coalesce(v_caller_id, n.created_by) AS actor_id,
      count(*)::integer AS sheet_count,
      min(n.id::text)::uuid AS sample_sheet_id
    FROM old_rows AS o
    JOIN new_rows AS n ON n.id = o.id
    WHERE n.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(o.status, ''))) <> 'submitted'
      AND lower(pg_catalog.btrim(coalesce(n.status, ''))) = 'submitted'
    GROUP BY n.school_id, coalesce(v_caller_id, n.created_by)
  LOOP
    PERFORM private.emit_admin_sheet_digest(
      'grade',
      v_group.school_id,
      v_group.actor_id,
      v_group.sample_sheet_id,
      v_group.sheet_count,
      v_caller_id
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_admins_attendance_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_group record;
BEGIN
  FOR v_group IN
    SELECT
      att.school_id,
      coalesce(v_caller_id, att.created_by, att.teacher_id) AS actor_id,
      count(*)::integer AS sheet_count,
      min(att.id::text)::uuid AS sample_sheet_id
    FROM inserted_rows AS att
    WHERE att.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(att.status, ''))) = 'submitted'
    GROUP BY att.school_id, coalesce(v_caller_id, att.created_by, att.teacher_id)
  LOOP
    PERFORM private.emit_admin_sheet_digest(
      'attendance',
      v_group.school_id,
      v_group.actor_id,
      v_group.sample_sheet_id,
      v_group.sheet_count,
      v_caller_id
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_admins_attendance_update_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_group record;
BEGIN
  FOR v_group IN
    SELECT
      n.school_id,
      coalesce(v_caller_id, n.created_by, n.teacher_id) AS actor_id,
      count(*)::integer AS sheet_count,
      min(n.id::text)::uuid AS sample_sheet_id
    FROM old_rows AS o
    JOIN new_rows AS n ON n.id = o.id
    WHERE n.school_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(o.status, ''))) <> 'submitted'
      AND lower(pg_catalog.btrim(coalesce(n.status, ''))) = 'submitted'
    GROUP BY n.school_id, coalesce(v_caller_id, n.created_by, n.teacher_id)
  LOOP
    PERFORM private.emit_admin_sheet_digest(
      'attendance',
      v_group.school_id,
      v_group.actor_id,
      v_group.sample_sheet_id,
      v_group.sheet_count,
      v_caller_id
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_admins_grade_insert_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins_grade_update_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins_attendance_insert_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins_attendance_update_stmt() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS grades_notify_admins_insert_stmt ON public.grades;
CREATE TRIGGER grades_notify_admins_insert_stmt
  AFTER INSERT ON public.grades
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_admins_grade_insert_stmt();

DROP TRIGGER IF EXISTS grades_notify_admins_update_stmt ON public.grades;
CREATE TRIGGER grades_notify_admins_update_stmt
  AFTER UPDATE ON public.grades
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_admins_grade_update_stmt();

DROP TRIGGER IF EXISTS attendance_notify_admins_insert_stmt ON public.attendance;
CREATE TRIGGER attendance_notify_admins_insert_stmt
  AFTER INSERT ON public.attendance
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_admins_attendance_insert_stmt();

DROP TRIGGER IF EXISTS attendance_notify_admins_update_stmt ON public.attendance;
CREATE TRIGGER attendance_notify_admins_update_stmt
  AFTER UPDATE ON public.attendance
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_admins_attendance_update_stmt();

-- ============================================================================
-- 2. Transfer Pending Action Alerts (`transfer_action_alert`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_transfer_preview(
  p_transfer_id uuid,
  p_source_school_id uuid,
  p_target_school_id uuid,
  p_source_student_id uuid,
  p_actor_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_student_name text;
  v_source_school_name text;
  v_target_school_name text;
BEGIN
  IF p_transfer_id IS NULL OR p_source_school_id IS NULL OR p_target_school_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'a student'),
    coalesce(nullif(pg_catalog.btrim(src_school.school_name), ''), 'the sending school'),
    coalesce(nullif(pg_catalog.btrim(tgt_school.school_name), ''), 'Another school')
  INTO v_student_name, v_source_school_name, v_target_school_name
  FROM public.schools AS src_school
  LEFT JOIN public.schools AS tgt_school
    ON tgt_school.id = p_target_school_id
  LEFT JOIN public.profiles AS profile
    ON profile.id = p_source_student_id
  WHERE src_school.id = p_source_school_id;

  -- Notify active Admins at the sending school (deduped once per transfer + previewing school + admin).
  PERFORM private.notify_active_school_admins(
    p_source_school_id,
    'Transfer Code Previewed by Another School',
    pg_catalog.format(
      '%s initiated a transfer preview for %s. Student transfer acceptance is pending.',
      coalesce(v_target_school_name, 'Another school'),
      coalesce(v_student_name, 'a student')
    ),
    'transfer_action_alert',
    NULL,
    pg_catalog.format('transfer_preview_src:%s:%s', p_transfer_id::text, p_target_school_id::text)
  );

  -- Notify other active Admins at the receiving school (e.g. when an accountant or co-admin previews).
  PERFORM private.notify_active_school_admins(
    p_target_school_id,
    'Incoming Transfer Initiated',
    pg_catalog.format(
      'An incoming transfer preview was started for %s from %s.',
      coalesce(v_student_name, 'a student'),
      coalesce(v_source_school_name, 'the sending school')
    ),
    'transfer_action_alert',
    p_actor_id,
    pg_catalog.format('transfer_preview_tgt:%s:%s', p_transfer_id::text, p_target_school_id::text)
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_transfer_preview(uuid, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;

-- Update preview_student_transfer to preserve all authorization checks while alerting Admins.
CREATE OR REPLACE FUNCTION public.preview_student_transfer(p_code_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_role text;
  v_actor_status text;
  v_target_school_id uuid;
  v_school_status text;
  v_transfer public.student_transfers%ROWTYPE;
  v_student_name text;
  v_source_student_code text;
  v_source_class text;
  v_source_year text;
  v_source_school_name text;
BEGIN
  IF v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Sign in as an authorized receiving-school administrator.';
  END IF;
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-fA-F]{64}$' THEN
    RAISE EXCEPTION 'Enter a valid transfer code.';
  END IF;

  SELECT lower(pg_catalog.btrim(coalesce(profile.role::text, ''))),
         lower(pg_catalog.btrim(coalesce(profile.status::text, ''))),
         profile.school_id,
         lower(pg_catalog.btrim(coalesce(school.status::text, '')))
    INTO v_actor_role, v_actor_status, v_target_school_id, v_school_status
  FROM public.profiles AS profile
  JOIN public.schools AS school ON school.id = profile.school_id
  WHERE profile.id = v_actor_id;

  IF NOT FOUND
     OR v_actor_status <> 'active'
     OR v_actor_role NOT IN ('admin', 'accountant')
     OR v_school_status <> 'active' THEN
    RAISE EXCEPTION 'Only an active school administrator or accountant can receive student transfers.';
  END IF;

  IF v_actor_role = 'admin' AND NOT EXISTS (
    SELECT 1 FROM public.student_transfer_admins AS transfer_admin
    WHERE transfer_admin.user_id = v_actor_id
      AND transfer_admin.school_id = v_target_school_id
  ) THEN
    RAISE EXCEPTION 'Your account is not authorized to receive student transfers for this school.';
  END IF;

  SELECT transfer.* INTO v_transfer
  FROM public.student_transfers AS transfer
  WHERE transfer.code_hash = pg_catalog.decode(pg_catalog.lower(p_code_hash), 'hex')
    AND transfer.status = 'code_issued'
    AND transfer.code_expires_at > now()
    AND v_target_school_id <> transfer.source_school_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer code is invalid, expired, already used, or not valid for your school.';
  END IF;

  SELECT profile.full_name, student.student_id, class.name, year.year_label, school.school_name
    INTO v_student_name, v_source_student_code, v_source_class, v_source_year, v_source_school_name
  FROM public.profiles AS profile
  LEFT JOIN public.students AS student
    ON student.id = profile.id
   AND student.school_id = v_transfer.source_school_id
  LEFT JOIN public.schools AS school
    ON school.id = v_transfer.source_school_id
  LEFT JOIN public.student_enrollments AS enrollment
    ON enrollment.id = v_transfer.source_enrollment_id
   AND enrollment.school_id = v_transfer.source_school_id
  LEFT JOIN public.classes AS class
    ON class.id = enrollment.class_id
   AND class.school_id = v_transfer.source_school_id
  LEFT JOIN public.academic_years AS year
    ON year.id = enrollment.academic_year_id
   AND year.school_id = v_transfer.source_school_id
  WHERE profile.id = v_transfer.source_student_id
    AND profile.school_id = v_transfer.source_school_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student transfer details are no longer available.';
  END IF;

  PERFORM private.notify_transfer_preview(
    v_transfer.id,
    v_transfer.source_school_id,
    v_target_school_id,
    v_transfer.source_student_id,
    v_actor_id
  );

  RETURN pg_catalog.jsonb_build_object(
    'transfer_id', v_transfer.id,
    'student_name', v_student_name,
    'source_student_code', v_source_student_code,
    'source_school_name', v_source_school_name,
    'source_school_id', v_transfer.source_school_id,
    'source_class_name', v_source_class,
    'source_year_label', v_source_year,
    'expires_at', v_transfer.code_expires_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.preview_student_transfer(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.preview_student_transfer(text) TO authenticated;

CREATE OR REPLACE FUNCTION private.notify_student_transfer_pending_action()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_caller_id uuid := (SELECT auth.uid());
  v_new_status text := lower(pg_catalog.btrim(coalesce(NEW.status, '')));
  v_old_status text := CASE WHEN TG_OP = 'UPDATE' THEN lower(pg_catalog.btrim(coalesce(OLD.status, ''))) ELSE '' END;
  v_student_name text;
  v_actor_name text;
  v_source_school_name text;
  v_target_school_name text;
BEGIN
  IF TG_OP = 'INSERT' AND v_new_status = 'code_issued' THEN
    SELECT
      coalesce(nullif(pg_catalog.btrim(student_profile.full_name), ''), 'a student'),
      coalesce(nullif(pg_catalog.btrim(creator_profile.full_name), ''), 'Staff')
    INTO v_student_name, v_actor_name
    FROM (SELECT NEW.source_student_id, NEW.created_by) AS ref
    LEFT JOIN public.profiles AS student_profile
      ON student_profile.id = ref.source_student_id
    LEFT JOIN public.profiles AS creator_profile
      ON creator_profile.id = ref.created_by;

    PERFORM private.notify_active_school_admins(
      NEW.source_school_id,
      'Outgoing Transfer Code Issued',
      pg_catalog.format(
        '%s generated a transfer code for %s (expires %s).',
        v_actor_name,
        v_student_name,
        pg_catalog.to_char(NEW.code_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI" UTC"')
      ),
      'transfer_action_alert',
      v_caller_id,
      'transfer_issued:' || NEW.id::text
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND v_new_status = 'accepted' AND v_old_status <> 'accepted' THEN
    SELECT
      coalesce(nullif(pg_catalog.btrim(student_profile.full_name), ''), 'a student'),
      coalesce(nullif(pg_catalog.btrim(src_school.school_name), ''), 'the sending school'),
      coalesce(nullif(pg_catalog.btrim(tgt_school.school_name), ''), 'Another school')
    INTO v_student_name, v_source_school_name, v_target_school_name
    FROM (SELECT NEW.source_student_id, NEW.source_school_id, NEW.target_school_id) AS ref
    LEFT JOIN public.profiles AS student_profile
      ON student_profile.id = ref.source_student_id
    LEFT JOIN public.schools AS src_school
      ON src_school.id = ref.source_school_id
    LEFT JOIN public.schools AS tgt_school
      ON tgt_school.id = ref.target_school_id;

    PERFORM private.notify_active_school_admins(
      NEW.source_school_id,
      'Transfer Code Accepted — Completion Pending',
      pg_catalog.format(
        '%s accepted the transfer code for %s. Final transfer completion is pending.',
        v_target_school_name,
        v_student_name
      ),
      'transfer_action_alert',
      NULL,
      'transfer_accepted_src:' || NEW.id::text
    );

    IF NEW.target_school_id IS NOT NULL THEN
      PERFORM private.notify_active_school_admins(
        NEW.target_school_id,
        'Incoming Transfer Accepted — Completion Pending',
        pg_catalog.format(
          'Transfer for %s from %s was accepted and awaits final enrollment placement.',
          v_student_name,
          v_source_school_name
        ),
        'transfer_action_alert',
        coalesce(v_caller_id, NEW.accepted_by),
        'transfer_accepted_tgt:' || NEW.id::text
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_student_transfer_pending_action()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_transfers_notify_pending_action ON public.student_transfers;
CREATE TRIGGER student_transfers_notify_pending_action
  AFTER INSERT OR UPDATE OF status ON public.student_transfers
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_student_transfer_pending_action();

-- Also harden target_school_name resolution in notify_completed_student_transfer() so transfer completion never fails if schools lacks a `name` column.
CREATE OR REPLACE FUNCTION private.notify_completed_student_transfer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_student_name text;
  v_target_school_name text;
  v_class_name text;
  v_year_label text;
  v_term_name text;
  v_student_code text;
  v_fee_status text;
  v_parent_message text;
  v_staff_message text;
BEGIN
  IF TG_OP <> 'UPDATE'
     OR lower(pg_catalog.btrim(coalesce(NEW.status, ''))) <> 'completed'
     OR lower(pg_catalog.btrim(coalesce(OLD.status, ''))) = 'completed'
     OR NEW.target_student_id IS NULL
     OR NEW.target_school_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(profile.full_name), ''),
    nullif(pg_catalog.btrim(coalesce(target_school.school_name, pg_catalog.to_jsonb(target_school)->>'name', '')), ''),
    nullif(pg_catalog.btrim(student.student_id), '')
  INTO v_student_name, v_target_school_name, v_student_code
  FROM public.students AS student
  LEFT JOIN public.profiles AS profile
    ON profile.id = student.id
  LEFT JOIN public.schools AS target_school
    ON target_school.id = NEW.target_school_id
  WHERE student.id = NEW.target_student_id
    AND student.school_id = NEW.target_school_id;

  SELECT
    nullif(pg_catalog.btrim(class.name), ''),
    nullif(pg_catalog.btrim(year.year_label), ''),
    nullif(pg_catalog.btrim(term.name), ''),
    nullif(pg_catalog.btrim(fee.status::text), '')
  INTO v_class_name, v_year_label, v_term_name, v_fee_status
  FROM public.student_enrollments AS enrollment
  LEFT JOIN public.classes AS class
    ON class.id = enrollment.class_id
   AND class.school_id = enrollment.school_id
  LEFT JOIN public.academic_years AS year
    ON year.id = enrollment.academic_year_id
   AND year.school_id = enrollment.school_id
  LEFT JOIN public.terms AS term
    ON term.id = enrollment.term_id
   AND term.school_id = enrollment.school_id
  LEFT JOIN public.student_fees AS fee
    ON fee.student_id = enrollment.student_id
   AND fee.school_id = enrollment.school_id
   AND fee.class_id = enrollment.class_id
   AND fee.academic_year_id = enrollment.academic_year_id
   AND fee.term_id = enrollment.term_id
  WHERE enrollment.student_id = NEW.target_student_id
    AND enrollment.school_id = NEW.target_school_id
  ORDER BY enrollment.created_at DESC NULLS LAST
  LIMIT 1;

  v_parent_message := pg_catalog.format(
    '%s has completed the transfer to %s and is placed in %s for %s, %s. New student ID: %s. The term fee bill is %s.',
    coalesce(v_student_name, 'The student'),
    coalesce(v_target_school_name, 'the receiving school'),
    coalesce(v_class_name, 'the assigned class'),
    coalesce(v_year_label, 'the selected academic year'),
    coalesce(v_term_name, 'the selected term'),
    coalesce(v_student_code, 'not assigned'),
    CASE
      WHEN lower(coalesce(v_fee_status, '')) = 'unpaid' THEN 'active and unpaid'
      WHEN v_fee_status IS NOT NULL THEN lower(v_fee_status)
      ELSE 'available'
    END
  );

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    NEW.target_school_id,
    NEW.target_student_id,
    'Student transfer completed',
    v_parent_message,
    'enrollment',
    false
  );

  v_staff_message := pg_catalog.format(
    '%s has redeemed the transfer code and officially moved to %s.',
    coalesce(v_student_name, 'The student'),
    coalesce(v_target_school_name, 'the receiving school')
  );

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  )
  SELECT
    NEW.source_school_id,
    recipient.user_id,
    'Student transfer completed',
    v_staff_message,
    'enrollment',
    false
  FROM (
    SELECT NEW.created_by AS user_id
    UNION
    SELECT transfer_admin.user_id
    FROM public.student_transfer_admins AS transfer_admin
    WHERE transfer_admin.school_id = NEW.source_school_id
  ) AS recipient
  JOIN public.profiles AS staff
    ON staff.id = recipient.user_id
   AND staff.school_id = NEW.source_school_id
   AND lower(pg_catalog.btrim(coalesce(staff.status::text, ''))) = 'active'
  WHERE recipient.user_id IS NOT NULL;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_completed_student_transfer()
  FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3, 4 & 5. Scheduled Admin Alerts (`process_admin_workflow_notifications`)
--    - subscription_expiry_warning (7d, 3d, 1d, 0d-if-no-grace, grace period)
--    - transfer_action_alert       (outgoing transfer code expiring within 24h)
--    - term_readiness_reminder     (assessment/semester closing within 3d with unsubmitted classes)
--    - parent_message_overdue_admin (open parent_message unanswered > 48h)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_admin_workflow_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_sent_count integer := 0;
  v_today date := (pg_catalog.now() AT TIME ZONE 'UTC')::date;
  v_trial_days integer := 30;
  v_grace_days integer := 0;
  v_auto_deactivate boolean := true;
  v_row record;
  v_bucket text;
  v_title text;
  v_message text;
  v_lock_date date;
BEGIN
  -- Keep dispatch log bounded.
  DELETE FROM private.notification_dispatch_log
  WHERE created_at < pg_catalog.now() - interval '45 days';

  SELECT
    greatest(coalesce(s.default_trial_days, 30), 1),
    greatest(coalesce(s.grace_period_days, 0), 0),
    coalesce(s.auto_deactivate_expired_schools, true)
  INTO v_trial_days, v_grace_days, v_auto_deactivate
  FROM public.cp_platform_settings AS s
  WHERE s.id = 'global'
  LIMIT 1;

  v_trial_days := coalesce(v_trial_days, 30);
  v_grace_days := coalesce(v_grace_days, 0);
  v_auto_deactivate := coalesce(v_auto_deactivate, true);

  -- A. Trial / Subscription Expiry & Grace Warning (`subscription_expiry_warning`)
  FOR v_row IN
    WITH latest_sub AS (
      SELECT DISTINCT ON (sub.school_id)
        sub.school_id,
        lower(pg_catalog.btrim(coalesce(sub.plan::text, ''))) AS plan_name,
        lower(pg_catalog.btrim(coalesce(sub.status::text, ''))) AS sub_status,
        (sub.end_date AT TIME ZONE 'UTC')::date AS end_date
      FROM public.subscriptions AS sub
      WHERE sub.school_id IS NOT NULL
      ORDER BY sub.school_id, sub.created_at DESC NULLS LAST, sub.id DESC
    ),
    school_windows AS (
      SELECT
        s.id AS school_id,
        CASE
          WHEN ls.school_id IS NOT NULL AND ls.end_date IS NOT NULL
            THEN ls.end_date
          ELSE (s.created_at AT TIME ZONE 'UTC')::date + v_trial_days
        END AS expiry_date,
        CASE
          WHEN ls.school_id IS NOT NULL AND ls.end_date IS NOT NULL AND ls.plan_name <> '' AND ls.plan_name <> 'trial'
            THEN initcap(ls.plan_name) || ' subscription'
          WHEN ls.school_id IS NOT NULL AND ls.end_date IS NOT NULL
            THEN 'trial plan'
          ELSE 'automatic free trial'
        END AS window_label,
        CASE
          WHEN ls.school_id IS NOT NULL AND ls.end_date IS NOT NULL AND ls.plan_name <> '' AND ls.plan_name <> 'trial'
            THEN 'sub'
          ELSE 'trial'
        END AS window_kind,
        ls.sub_status
      FROM public.schools AS s
      LEFT JOIN latest_sub AS ls
        ON ls.school_id = s.id
      WHERE lower(pg_catalog.btrim(coalesce(s.status, ''))) = 'active'
        AND (
          ls.school_id IS NULL
          OR ls.end_date IS NOT NULL
          OR (ls.sub_status = 'active' AND ls.plan_name IN ('', 'trial'))
        )
    )
    SELECT
      sw.school_id,
      sw.expiry_date,
      sw.window_label,
      sw.window_kind,
      sw.sub_status,
      (sw.expiry_date - v_today)::integer AS days_left
    FROM school_windows AS sw
    WHERE (
      (sw.sub_status IS NULL OR sw.sub_status = 'active')
      AND (
        (sw.expiry_date - v_today) IN (7, 3, 1)
        OR ((sw.expiry_date - v_today) = 0 AND v_grace_days = 0)
      )
    )
    OR (
      v_auto_deactivate
      AND v_grace_days > 0
      AND (sw.sub_status IN ('active', 'expired'))
      AND (sw.expiry_date - v_today) BETWEEN (-v_grace_days) AND -1
    )
  LOOP
    IF v_row.days_left < 0 THEN
      v_bucket := 'grace';
      v_lock_date := v_row.expiry_date + v_grace_days;
      v_title := 'Subscription Grace Period Active';
      v_message := pg_catalog.format(
        'Your school''s %s ended on %s and is in its %s-day grace period. Portal access locks after %s — renew now.',
        v_row.window_label,
        v_row.expiry_date::text,
        v_grace_days,
        v_lock_date::text
      );
    ELSIF v_row.days_left = 0 THEN
      v_bucket := '0d';
      v_title := CASE WHEN v_row.window_kind = 'trial' THEN 'School Trial Expires Today' ELSE 'Subscription Expires Today' END;
      v_message := pg_catalog.format(
        'Your school''s %s expires today (%s). Renew before automatic access lock takes effect.',
        v_row.window_label,
        v_row.expiry_date::text
      );
    ELSE
      v_bucket := v_row.days_left::text || 'd';
      v_title := CASE
        WHEN v_row.window_kind = 'trial' AND v_row.days_left = 1 THEN 'School Trial Expires Tomorrow'
        WHEN v_row.window_kind = 'trial' THEN pg_catalog.format('School Trial Expires in %s Days', v_row.days_left)
        WHEN v_row.days_left = 1 THEN 'Subscription Expires Tomorrow'
        ELSE pg_catalog.format('Subscription Expires in %s Days', v_row.days_left)
      END;
      v_message := pg_catalog.format(
        'Your school''s %s expires %s (%s).%s Open Subscription & Plan to keep portal access active.',
        v_row.window_label,
        CASE WHEN v_row.days_left = 1 THEN 'tomorrow' ELSE 'in ' || v_row.days_left::text || ' days' END,
        v_row.expiry_date::text,
        CASE
          WHEN v_auto_deactivate AND v_grace_days > 0
            THEN ' A ' || v_grace_days::text || '-day grace period applies before deactivation.'
          ELSE ''
        END
      );
    END IF;

    v_sent_count := v_sent_count + private.notify_active_school_admins(
      v_row.school_id,
      v_title,
      v_message,
      'subscription_expiry_warning',
      NULL,
      pg_catalog.format('admin_sub_warn:%s:%s:%s:%s', v_row.school_id::text, v_row.window_kind, v_row.expiry_date::text, v_bucket)
    );
  END LOOP;

  -- B. Outgoing Transfer Code Nearing Expiration (`transfer_action_alert`, within 24h)
  FOR v_row IN
    SELECT
      st.id AS transfer_id,
      st.source_school_id,
      st.code_expires_at,
      coalesce(nullif(pg_catalog.btrim(profile.full_name), ''), 'a student') AS student_name
    FROM public.student_transfers AS st
    JOIN public.schools AS school
      ON school.id = st.source_school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    LEFT JOIN public.profiles AS profile
      ON profile.id = st.source_student_id
    WHERE lower(pg_catalog.btrim(coalesce(st.status, ''))) = 'code_issued'
      AND st.code_expires_at > pg_catalog.now()
      AND st.code_expires_at <= pg_catalog.now() + interval '24 hours'
  LOOP
    v_sent_count := v_sent_count + private.notify_active_school_admins(
      v_row.source_school_id,
      'Outgoing Transfer Code Expiring Soon',
      pg_catalog.format(
        'The transfer code for %s expires within 24 hours (%s) and has not been redeemed yet.',
        v_row.student_name,
        pg_catalog.to_char(v_row.code_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI" UTC"')
      ),
      'transfer_action_alert',
      NULL,
      'transfer_expiring_24h:' || v_row.transfer_id::text
    );
  END LOOP;

  -- C1. Assessment Period Closing Soon — Classes Missing Submitted Grades (`term_readiness_reminder`)
  FOR v_row IN
    WITH closing_assessments AS (
      SELECT
        a.id AS window_id,
        a.school_id,
        coalesce(nullif(pg_catalog.btrim(a.name), ''), 'Active Assessment Period') AS window_name,
        a.end_date,
        (a.end_date - v_today)::integer AS days_left,
        coalesce(
          a.academic_year_id,
          (
            SELECT ay.id
            FROM public.academic_years AS ay
            WHERE ay.school_id = a.school_id
              AND lower(pg_catalog.btrim(coalesce(ay.status, ''))) = 'active'
            LIMIT 1
          )
        ) AS resolved_year_id
      FROM public.assessments AS a
      JOIN public.schools AS school
        ON school.id = a.school_id
       AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
      WHERE lower(pg_catalog.btrim(coalesce(a.status, ''))) = 'active'
        AND a.end_date IS NOT NULL
        AND (a.end_date - v_today) BETWEEN 1 AND 3
    ),
    candidate_classes AS (
      SELECT
        ca.window_id,
        ca.school_id,
        c.id AS class_id,
        coalesce(nullif(pg_catalog.btrim(c.name), ''), 'Unnamed Class') AS class_name,
        EXISTS (
          SELECT 1
          FROM public.grades AS g
          WHERE g.school_id = ca.school_id
            AND g.class_id = c.id
            AND g.assessment_id = ca.window_id
            AND (ca.resolved_year_id IS NULL OR g.academic_year_id = ca.resolved_year_id)
            AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'submitted'
        ) AS has_submitted
      FROM closing_assessments AS ca
      JOIN public.classes AS c
        ON c.school_id = ca.school_id
       AND lower(pg_catalog.btrim(coalesce(c.status, ''))) = 'active'
       AND coalesce(c.is_archived, false) = false
      WHERE EXISTS (
        SELECT 1
        FROM public.student_enrollments AS se
        WHERE se.school_id = ca.school_id
          AND se.class_id = c.id
          AND (ca.resolved_year_id IS NULL OR se.academic_year_id = ca.resolved_year_id)
          AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
              NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
      )
      OR EXISTS (
        SELECT 1
        FROM public.teacher_assignments AS ta
        WHERE ta.school_id = ca.school_id
          AND ta.class_id = c.id
          AND (ca.resolved_year_id IS NULL OR ta.academic_year_id = ca.resolved_year_id)
          AND lower(pg_catalog.btrim(coalesce(ta.status, ''))) = 'active'
      )
    ),
    draft_counts AS (
      SELECT
        ca.window_id,
        count(g.id)::integer AS drafted_sheets
      FROM closing_assessments AS ca
      JOIN public.grades AS g
        ON g.school_id = ca.school_id
       AND g.assessment_id = ca.window_id
       AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'drafted'
      GROUP BY ca.window_id
    )
    SELECT
      ca.window_id,
      ca.school_id,
      ca.window_name,
      ca.end_date,
      ca.days_left,
      count(cc.class_id)::integer AS total_classes,
      count(cc.class_id) FILTER (WHERE NOT cc.has_submitted)::integer AS missing_classes,
      pg_catalog.array_to_string(
        (pg_catalog.array_agg(cc.class_name ORDER BY cc.class_name) FILTER (WHERE NOT cc.has_submitted))[1:3],
        ', '
      ) AS sample_missing_classes,
      coalesce(dc.drafted_sheets, 0)::integer AS drafted_sheets
    FROM closing_assessments AS ca
    JOIN candidate_classes AS cc
      ON cc.window_id = ca.window_id
    LEFT JOIN draft_counts AS dc
      ON dc.window_id = ca.window_id
    GROUP BY ca.window_id, ca.school_id, ca.window_name, ca.end_date, ca.days_left, dc.drafted_sheets
    HAVING count(cc.class_id) FILTER (WHERE NOT cc.has_submitted) > 0
       OR coalesce(dc.drafted_sheets, 0) > 0
  LOOP
    v_bucket := CASE WHEN v_row.days_left = 1 THEN '24h' ELSE 'advance' END;
    v_title := CASE
      WHEN v_row.days_left = 1 THEN '24h Assessment Lock — Missing Grades'
      ELSE 'Assessment Closing Soon — Missing Grades'
    END;
    IF v_row.missing_classes > 0 THEN
      v_message := pg_catalog.format(
        '%s closes %s (%s). %s of %s active class%s have not submitted grades yet%s%s.',
        v_row.window_name,
        CASE WHEN v_row.days_left = 1 THEN 'tomorrow' ELSE 'in ' || v_row.days_left::text || ' days' END,
        v_row.end_date::text,
        v_row.missing_classes,
        v_row.total_classes,
        CASE WHEN v_row.total_classes = 1 THEN '' ELSE 'es' END,
        CASE
          WHEN v_row.sample_missing_classes IS NOT NULL
            THEN ' (' || v_row.sample_missing_classes || CASE WHEN v_row.missing_classes > 3 THEN ', ...' ELSE '' END || ')'
          ELSE ''
        END,
        CASE
          WHEN coalesce(v_row.drafted_sheets, 0) > 0
            THEN '; ' || v_row.drafted_sheets::text || ' drafted sheet(s) pending'
          ELSE ''
        END
      );
    ELSE
      v_message := pg_catalog.format(
        '%s closes %s (%s). All %s active class%s have submitted grades, but %s drafted sheet(s) remain unsubmitted.',
        v_row.window_name,
        CASE WHEN v_row.days_left = 1 THEN 'tomorrow' ELSE 'in ' || v_row.days_left::text || ' days' END,
        v_row.end_date::text,
        v_row.total_classes,
        CASE WHEN v_row.total_classes = 1 THEN '' ELSE 'es' END,
        coalesce(v_row.drafted_sheets, 0)
      );
    END IF;

    v_sent_count := v_sent_count + private.notify_active_school_admins(
      v_row.school_id,
      v_title,
      v_message,
      'term_readiness_reminder',
      NULL,
      pg_catalog.format('admin_readiness:assessment:%s:%s', v_row.window_id::text, v_bucket)
    );
  END LOOP;

  -- C2. Semester / Term Closing Soon — Classes Missing Submitted Grades (`term_readiness_reminder`)
  FOR v_row IN
    WITH closing_terms AS (
      SELECT
        t.id AS window_id,
        t.school_id,
        t.academic_year_id,
        coalesce(nullif(pg_catalog.btrim(t.name), ''), 'Active Semester') AS window_name,
        t.end_date,
        (t.end_date - v_today)::integer AS days_left
      FROM public.terms AS t
      JOIN public.schools AS school
        ON school.id = t.school_id
       AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
      WHERE lower(pg_catalog.btrim(coalesce(t.status, ''))) = 'active'
        AND coalesce(t.is_archived, false) = false
        AND t.end_date IS NOT NULL
        AND (t.end_date - v_today) BETWEEN 1 AND 3
    ),
    candidate_classes AS (
      SELECT
        ct.window_id,
        ct.school_id,
        c.id AS class_id,
        coalesce(nullif(pg_catalog.btrim(c.name), ''), 'Unnamed Class') AS class_name,
        EXISTS (
          SELECT 1
          FROM public.grades AS g
          WHERE g.school_id = ct.school_id
            AND g.class_id = c.id
            AND g.term_id = ct.window_id
            AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'submitted'
        ) AS has_submitted
      FROM closing_terms AS ct
      JOIN public.classes AS c
        ON c.school_id = ct.school_id
       AND lower(pg_catalog.btrim(coalesce(c.status, ''))) = 'active'
       AND coalesce(c.is_archived, false) = false
      WHERE EXISTS (
        SELECT 1
        FROM public.student_enrollments AS se
        WHERE se.school_id = ct.school_id
          AND se.class_id = c.id
          AND se.academic_year_id = ct.academic_year_id
          AND lower(pg_catalog.btrim(coalesce(se.enrollment_status, 'normal')))
              NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
      )
      OR EXISTS (
        SELECT 1
        FROM public.teacher_assignments AS ta
        WHERE ta.school_id = ct.school_id
          AND ta.class_id = c.id
          AND ta.academic_year_id = ct.academic_year_id
          AND lower(pg_catalog.btrim(coalesce(ta.status, ''))) = 'active'
      )
    ),
    draft_counts AS (
      SELECT
        ct.window_id,
        count(g.id)::integer AS drafted_sheets
      FROM closing_terms AS ct
      JOIN public.grades AS g
        ON g.school_id = ct.school_id
       AND g.term_id = ct.window_id
       AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'drafted'
      GROUP BY ct.window_id
    )
    SELECT
      ct.window_id,
      ct.school_id,
      ct.window_name,
      ct.end_date,
      ct.days_left,
      count(cc.class_id)::integer AS total_classes,
      count(cc.class_id) FILTER (WHERE NOT cc.has_submitted)::integer AS missing_classes,
      pg_catalog.array_to_string(
        (pg_catalog.array_agg(cc.class_name ORDER BY cc.class_name) FILTER (WHERE NOT cc.has_submitted))[1:3],
        ', '
      ) AS sample_missing_classes,
      coalesce(dc.drafted_sheets, 0)::integer AS drafted_sheets
    FROM closing_terms AS ct
    JOIN candidate_classes AS cc
      ON cc.window_id = ct.window_id
    LEFT JOIN draft_counts AS dc
      ON dc.window_id = ct.window_id
    GROUP BY ct.window_id, ct.school_id, ct.window_name, ct.end_date, ct.days_left, dc.drafted_sheets
    HAVING count(cc.class_id) FILTER (WHERE NOT cc.has_submitted) > 0
       OR coalesce(dc.drafted_sheets, 0) > 0
  LOOP
    v_bucket := CASE WHEN v_row.days_left = 1 THEN '24h' ELSE 'advance' END;
    v_title := CASE
      WHEN v_row.days_left = 1 THEN '24h Semester Lock — Missing Grades'
      ELSE 'Semester Closing Soon — Missing Grades'
    END;
    IF v_row.missing_classes > 0 THEN
      v_message := pg_catalog.format(
        '%s closes %s (%s) before term lock/report cards. %s of %s active class%s have not submitted grades yet%s%s.',
        v_row.window_name,
        CASE WHEN v_row.days_left = 1 THEN 'tomorrow' ELSE 'in ' || v_row.days_left::text || ' days' END,
        v_row.end_date::text,
        v_row.missing_classes,
        v_row.total_classes,
        CASE WHEN v_row.total_classes = 1 THEN '' ELSE 'es' END,
        CASE
          WHEN v_row.sample_missing_classes IS NOT NULL
            THEN ' (' || v_row.sample_missing_classes || CASE WHEN v_row.missing_classes > 3 THEN ', ...' ELSE '' END || ')'
          ELSE ''
        END,
        CASE
          WHEN coalesce(v_row.drafted_sheets, 0) > 0
            THEN '; ' || v_row.drafted_sheets::text || ' drafted sheet(s) pending'
          ELSE ''
        END
      );
    ELSE
      v_message := pg_catalog.format(
        '%s closes %s (%s) before term lock/report cards. All %s active class%s have submitted grades, but %s drafted sheet(s) remain unsubmitted.',
        v_row.window_name,
        CASE WHEN v_row.days_left = 1 THEN 'tomorrow' ELSE 'in ' || v_row.days_left::text || ' days' END,
        v_row.end_date::text,
        v_row.total_classes,
        CASE WHEN v_row.total_classes = 1 THEN '' ELSE 'es' END,
        coalesce(v_row.drafted_sheets, 0)
      );
    END IF;

    v_sent_count := v_sent_count + private.notify_active_school_admins(
      v_row.school_id,
      v_title,
      v_message,
      'term_readiness_reminder',
      NULL,
      pg_catalog.format('admin_readiness:term:%s:%s', v_row.window_id::text, v_bucket)
    );
  END LOOP;

  -- D. Overdue Parent Message Alert (`parent_message_overdue_admin`, > 48 hours without staff reply)
  FOR v_row IN
    SELECT
      pm.id AS message_id,
      pm.school_id,
      initcap(coalesce(nullif(pg_catalog.btrim(pm.category), ''), 'parent')) AS category_label,
      coalesce(nullif(pg_catalog.btrim(pm.subject), ''), 'Parent inquiry') AS subject_label,
      coalesce(nullif(pg_catalog.btrim(student_profile.full_name), ''), 'A student') AS student_name
    FROM public.parent_messages AS pm
    JOIN public.schools AS school
      ON school.id = pm.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    LEFT JOIN public.profiles AS student_profile
      ON student_profile.id = pm.student_id
    WHERE lower(pg_catalog.btrim(coalesce(pm.status, ''))) = 'open'
      AND pm.created_at <= pg_catalog.now() - interval '48 hours'
      AND pm.created_at >= pg_catalog.now() - interval '14 days'
      AND NOT EXISTS (
        SELECT 1
        FROM public.parent_message_replies AS reply
        WHERE reply.message_id = pm.id
          AND reply.author_id <> pm.sender_id
      )
  LOOP
    v_sent_count := v_sent_count + private.notify_active_school_admins(
      v_row.school_id,
      'Overdue Parent Message (48h+)',
      pg_catalog.format(
        'Unanswered %s message for %s''s parent ("%s") has remained open for over 48 hours.',
        v_row.category_label,
        v_row.student_name,
        v_row.subject_label
      ),
      'parent_message_overdue_admin',
      NULL,
      'admin_pm_overdue_48h:' || v_row.message_id::text
    );
  END LOOP;

  RETURN v_sent_count;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_admin_workflow_notifications()
  FROM PUBLIC, anon, authenticated;

-- Schedule execution every 15 minutes via pg_cron when already enabled (avoids
-- Supabase extension privilege hooks throwing 2BP01 inside SQL Editor / migrations).
DO $cron_setup$
DECLARE
  v_existing_job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    SELECT jobid
      INTO v_existing_job_id
    FROM cron.job
    WHERE jobname = 'notify-admin-workflow-alerts';

    IF v_existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_existing_job_id);
    END IF;

    PERFORM cron.schedule(
      'notify-admin-workflow-alerts',
      '*/15 * * * *',
      'SELECT private.process_admin_workflow_notifications();'
    );
  ELSE
    RAISE NOTICE 'pg_cron is not enabled yet; enable pg_cron in Supabase Database -> Extensions and re-run this schedule block.';
  END IF;
END;
$cron_setup$;

-- Prevent authenticated sessions from forging database-driven Admin alerts.
DROP POLICY IF EXISTS "Only database events create admin workflow notices"
  ON public.notifications;
CREATE POLICY "Only database events create admin workflow notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'admin_submission_digest',
      'subscription_expiry_warning',
      'transfer_action_alert',
      'term_readiness_reminder',
      'parent_message_overdue_admin'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
