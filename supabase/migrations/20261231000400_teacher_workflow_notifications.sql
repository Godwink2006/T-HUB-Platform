-- Teacher workflow notifications:
--   1. teacher_assignment : Assigned / removed class/subject or Class Teacher role updates
--   2. timetable_update   : Active timetable published/edited or active bell period updated
--   3. deadline_reminder  : 48h & 24h warning before active assessments or terms close with drafted sheets
--   4. class_roster       : Student(s) joined or left a class taught by active teachers
--   5. parent_message_sla : 24h & 48h reminder when an assigned parent message stays open without reply

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- Private deduplication store for scheduled deadline/SLA alerts and statement-level
-- multi-step transaction collapsing (invisible to Data API roles).
CREATE TABLE IF NOT EXISTS private.notification_dispatch_log (
  dedup_key text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON TABLE private.notification_dispatch_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.claim_teacher_notification(p_dedup_key text)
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

REVOKE ALL ON FUNCTION private.claim_teacher_notification(text)
  FROM PUBLIC, anon, authenticated;

-- Supporting indexes for teacher trigger joins and hourly deadline/SLA scans.
CREATE INDEX IF NOT EXISTS teacher_assignments_active_class_idx
  ON public.teacher_assignments (school_id, class_id, academic_year_id, teacher_id);

CREATE INDEX IF NOT EXISTS grades_school_window_status_idx
  ON public.grades (school_id, status, assessment_id, term_id, created_by);

CREATE INDEX IF NOT EXISTS attendance_school_window_status_idx
  ON public.attendance (school_id, status, assessment_id, term_id, teacher_id, created_by);

CREATE INDEX IF NOT EXISTS parent_messages_status_created_idx
  ON public.parent_messages (status, created_at, school_id);

CREATE INDEX IF NOT EXISTS timetable_lessons_period_timetable_idx
  ON public.timetable_lessons (school_id, period_id, timetable_id, teacher_id);

-- ============================================================================
-- 1. Teacher Assignment Notifications (`teacher_assignment`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_teacher_assignment_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_group record;
  v_title text;
  v_message text;
BEGIN
  FOR v_group IN
    SELECT
      row_item.school_id,
      row_item.teacher_id,
      count(*)::integer AS item_count,
      bool_or(coalesce(row_item.is_class_teacher, false)) AS has_class_teacher,
      max(nullif(pg_catalog.btrim(coalesce(year_row.year_label, '')), '')) AS year_label,
      min(
        pg_catalog.concat_ws(
          ' · ',
          nullif(pg_catalog.btrim(coalesce(class_row.name, '')), ''),
          nullif(pg_catalog.btrim(coalesce(subject_row.name, '')), '')
        )
      ) AS sample_label
    FROM inserted_rows AS row_item
    JOIN public.profiles AS teacher
      ON teacher.id = row_item.teacher_id
     AND teacher.school_id = row_item.school_id
     AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
     AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
    JOIN public.schools AS school
      ON school.id = row_item.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = row_item.class_id
     AND class_row.school_id = row_item.school_id
    LEFT JOIN public.subjects AS subject_row
      ON subject_row.id = row_item.subject_id
     AND subject_row.school_id = row_item.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = row_item.academic_year_id
     AND year_row.school_id = row_item.school_id
    WHERE row_item.school_id IS NOT NULL
      AND row_item.teacher_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(row_item.status, 'active'))) = 'active'
    GROUP BY row_item.school_id, row_item.teacher_id
  LOOP
    IF v_group.item_count = 1 THEN
      v_title := 'New Teaching Assignment';
      v_message := pg_catalog.format(
        'You were assigned to %s%s%s.',
        coalesce(nullif(v_group.sample_label, ''), 'a class & subject'),
        CASE
          WHEN v_group.year_label IS NOT NULL THEN ' (' || v_group.year_label || ')'
          ELSE ''
        END,
        CASE
          WHEN v_group.has_class_teacher THEN ' as Class Teacher'
          ELSE ''
        END
      );
    ELSE
      v_title := 'Teaching Assignments Updated';
      v_message := pg_catalog.format(
        'You received %s new teaching assignments%s (including %s).',
        v_group.item_count,
        CASE
          WHEN v_group.year_label IS NOT NULL THEN ' for ' || v_group.year_label
          ELSE ''
        END,
        coalesce(nullif(v_group.sample_label, ''), 'multiple classes')
      );
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      v_group.school_id,
      v_group.teacher_id,
      v_title,
      pg_catalog.left(v_message, 240),
      'teacher_assignment',
      false
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_teacher_assignment_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_school_id uuid;
  v_class_name text;
  v_subject_name text;
  v_year_label text;
  v_scope_label text;
  v_old_status text;
  v_new_status text;
  v_title text;
  v_message text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_old_status := lower(pg_catalog.btrim(coalesce(OLD.status, '')));
    IF v_old_status <> 'active' OR OLD.school_id IS NULL OR OLD.teacher_id IS NULL THEN
      RETURN OLD;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.profiles AS teacher
      JOIN public.schools AS school ON school.id = OLD.school_id
      WHERE teacher.id = OLD.teacher_id
        AND teacher.school_id = OLD.school_id
        AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
        AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
        AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    ) THEN
      RETURN OLD;
    END IF;

    SELECT
      nullif(pg_catalog.btrim(c.name), ''),
      nullif(pg_catalog.btrim(s.name), ''),
      nullif(pg_catalog.btrim(y.year_label), '')
    INTO v_class_name, v_subject_name, v_year_label
    FROM (SELECT OLD.class_id, OLD.subject_id, OLD.academic_year_id) AS ref
    LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = OLD.school_id
    LEFT JOIN public.subjects AS s ON s.id = ref.subject_id AND s.school_id = OLD.school_id
    LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = OLD.school_id;

    v_scope_label := coalesce(nullif(pg_catalog.concat_ws(' · ', v_class_name, v_subject_name), ''), 'a class assignment');
    v_message := pg_catalog.format(
      'Your teaching assignment for %s%s was removed.',
      v_scope_label,
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    );

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      OLD.school_id, OLD.teacher_id, 'Teaching Assignment Removed', pg_catalog.left(v_message, 240), 'teacher_assignment', false
    );
    RETURN OLD;
  END IF;

  -- UPDATE path
  v_school_id := NEW.school_id;
  v_old_status := lower(pg_catalog.btrim(coalesce(OLD.status, '')));
  v_new_status := lower(pg_catalog.btrim(coalesce(NEW.status, '')));

  IF v_school_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip pure description / timestamp updates with no functional change.
  IF OLD.teacher_id IS NOT DISTINCT FROM NEW.teacher_id
     AND OLD.class_id IS NOT DISTINCT FROM NEW.class_id
     AND OLD.subject_id IS NOT DISTINCT FROM NEW.subject_id
     AND OLD.academic_year_id IS NOT DISTINCT FROM NEW.academic_year_id
     AND v_old_status = v_new_status
     AND coalesce(OLD.is_class_teacher, false) = coalesce(NEW.is_class_teacher, false) THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.schools AS school
    WHERE school.id = v_school_id
      AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
  ) THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(c.name), ''),
    nullif(pg_catalog.btrim(s.name), ''),
    nullif(pg_catalog.btrim(y.year_label), '')
  INTO v_class_name, v_subject_name, v_year_label
  FROM (SELECT NEW.class_id, NEW.subject_id, NEW.academic_year_id) AS ref
  LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = v_school_id
  LEFT JOIN public.subjects AS s ON s.id = ref.subject_id AND s.school_id = v_school_id
  LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = v_school_id;

  v_scope_label := coalesce(nullif(pg_catalog.concat_ws(' · ', v_class_name, v_subject_name), ''), 'a class assignment');

  -- If reassigned from an old active teacher to a new teacher, notify old teacher of removal.
  IF OLD.teacher_id IS NOT NULL
     AND OLD.teacher_id IS DISTINCT FROM NEW.teacher_id
     AND v_old_status = 'active'
     AND EXISTS (
       SELECT 1 FROM public.profiles AS t
       WHERE t.id = OLD.teacher_id
         AND t.school_id = v_school_id
         AND lower(pg_catalog.btrim(coalesce(t.role, ''))) = 'teacher'
         AND lower(pg_catalog.btrim(coalesce(t.status, ''))) = 'active'
     ) THEN
    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      v_school_id,
      OLD.teacher_id,
      'Teaching Assignment Removed',
      pg_catalog.left(
        pg_catalog.format(
          'Your teaching assignment for %s%s was reassigned.',
          v_scope_label,
          CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
        ),
        240
      ),
      'teacher_assignment',
      false
    );
  END IF;

  IF NEW.teacher_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles AS t
    WHERE t.id = NEW.teacher_id
      AND t.school_id = v_school_id
      AND lower(pg_catalog.btrim(coalesce(t.role, ''))) = 'teacher'
      AND lower(pg_catalog.btrim(coalesce(t.status, ''))) = 'active'
  ) THEN
    RETURN NEW;
  END IF;

  IF OLD.teacher_id IS DISTINCT FROM NEW.teacher_id AND v_new_status = 'active' THEN
    v_title := 'New Teaching Assignment';
    v_message := pg_catalog.format(
      'You were assigned to %s%s%s.',
      v_scope_label,
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END,
      CASE WHEN coalesce(NEW.is_class_teacher, false) THEN ' as Class Teacher' ELSE '' END
    );
  ELSIF v_old_status = 'active' AND v_new_status <> 'active' THEN
    v_title := 'Teaching Assignment Removed';
    v_message := pg_catalog.format(
      'Your teaching assignment for %s%s was marked %s.',
      v_scope_label,
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END,
      initcap(v_new_status)
    );
  ELSIF v_old_status <> 'active' AND v_new_status = 'active' THEN
    v_title := 'Teaching Assignment Reactivated';
    v_message := pg_catalog.format(
      'Your teaching assignment for %s%s is now Active.',
      v_scope_label,
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    );
  ELSIF v_new_status = 'active'
    AND coalesce(OLD.is_class_teacher, false) IS DISTINCT FROM coalesce(NEW.is_class_teacher, false) THEN
    v_title := 'Class Teacher Role Updated';
    v_message := CASE
      WHEN coalesce(NEW.is_class_teacher, false) THEN
        pg_catalog.format(
          'You were designated Class Teacher for %s%s.',
          coalesce(v_class_name, 'your assigned class'),
          CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
        )
      ELSE
        pg_catalog.format(
          'Your Class Teacher designation for %s%s was updated.',
          coalesce(v_class_name, 'your assigned class'),
          CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
        )
    END;
  ELSIF v_new_status = 'active' THEN
    v_title := 'Teaching Assignment Updated';
    v_message := pg_catalog.format(
      'Your teaching assignment for %s%s was updated.',
      v_scope_label,
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    );
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    v_school_id, NEW.teacher_id, v_title, pg_catalog.left(v_message, 240), 'teacher_assignment', false
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_teacher_assignment_insert_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_teacher_assignment_row_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS teacher_assignments_notify_insert_stmt ON public.teacher_assignments;
CREATE TRIGGER teacher_assignments_notify_insert_stmt
  AFTER INSERT ON public.teacher_assignments
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_teacher_assignment_insert_stmt();

DROP TRIGGER IF EXISTS teacher_assignments_notify_row_change ON public.teacher_assignments;
CREATE TRIGGER teacher_assignments_notify_row_change
  AFTER UPDATE OR DELETE ON public.teacher_assignments
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_teacher_assignment_row_change();

-- ============================================================================
-- 2. Timetable & Bell Period Update Notifications (`timetable_update`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.emit_timetable_teacher_notice(
  p_school_id uuid,
  p_timetable_id uuid,
  p_teacher_id uuid,
  p_title text,
  p_message text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_claim_key text;
BEGIN
  IF p_school_id IS NULL OR p_timetable_id IS NULL OR p_teacher_id IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS teacher
    JOIN public.schools AS school ON school.id = p_school_id
    WHERE teacher.id = p_teacher_id
      AND teacher.school_id = p_school_id
      AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
      AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
      AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
  ) THEN
    RETURN;
  END IF;

  -- Collapse DELETE + INSERT + UPDATE within one timetable save transaction to 1 alert/teacher.
  v_claim_key := pg_catalog.format(
    'tt:%s:%s:%s:xact:%s',
    p_school_id::text,
    p_timetable_id::text,
    p_teacher_id::text,
    pg_catalog.pg_current_xact_id()::text
  );

  IF NOT private.claim_teacher_notification(v_claim_key) THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (
    school_id, user_id, title, message, type, is_read
  ) VALUES (
    p_school_id,
    p_teacher_id,
    p_title,
    pg_catalog.left(p_message, 240),
    'timetable_update',
    false
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_timetable_lessons_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT DISTINCT
      lesson.school_id,
      lesson.timetable_id,
      lesson.teacher_id,
      nullif(pg_catalog.btrim(class_row.name), '') AS class_name,
      nullif(pg_catalog.btrim(year_row.year_label), '') AS year_label
    FROM inserted_rows AS lesson
    JOIN public.timetables AS tt
      ON tt.id = lesson.timetable_id
     AND tt.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = tt.class_id
     AND class_row.school_id = tt.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = tt.academic_year_id
     AND year_row.school_id = tt.school_id
    WHERE lesson.teacher_id IS NOT NULL
      AND coalesce(lesson.is_break, false) = false
  LOOP
    PERFORM private.emit_timetable_teacher_notice(
      v_row.school_id,
      v_row.timetable_id,
      v_row.teacher_id,
      'Timetable Updated',
      pg_catalog.format(
        'Your teaching schedule for %s%s was updated. Check My Timetable for your latest lesson slots.',
        coalesce(v_row.class_name, 'an active class'),
        CASE WHEN v_row.year_label IS NOT NULL THEN ' (' || v_row.year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_timetable_lessons_update_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT DISTINCT
      target.school_id,
      target.timetable_id,
      target.teacher_id,
      nullif(pg_catalog.btrim(class_row.name), '') AS class_name,
      nullif(pg_catalog.btrim(year_row.year_label), '') AS year_label
    FROM (
      SELECT school_id, timetable_id, teacher_id
      FROM new_rows
      WHERE teacher_id IS NOT NULL AND coalesce(is_break, false) = false
      UNION
      SELECT school_id, timetable_id, teacher_id
      FROM old_rows
      WHERE teacher_id IS NOT NULL AND coalesce(is_break, false) = false
    ) AS target
    JOIN public.timetables AS tt
      ON tt.id = target.timetable_id
     AND tt.school_id = target.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = tt.class_id
     AND class_row.school_id = tt.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = tt.academic_year_id
     AND year_row.school_id = tt.school_id
  LOOP
    PERFORM private.emit_timetable_teacher_notice(
      v_row.school_id,
      v_row.timetable_id,
      v_row.teacher_id,
      'Timetable Updated',
      pg_catalog.format(
        'Your teaching schedule for %s%s was updated. Check My Timetable for your latest lesson slots.',
        coalesce(v_row.class_name, 'an active class'),
        CASE WHEN v_row.year_label IS NOT NULL THEN ' (' || v_row.year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_timetable_lessons_delete_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
BEGIN
  FOR v_row IN
    SELECT DISTINCT
      lesson.school_id,
      lesson.timetable_id,
      lesson.teacher_id,
      nullif(pg_catalog.btrim(class_row.name), '') AS class_name,
      nullif(pg_catalog.btrim(year_row.year_label), '') AS year_label
    FROM deleted_rows AS lesson
    JOIN public.timetables AS tt
      ON tt.id = lesson.timetable_id
     AND tt.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    LEFT JOIN public.classes AS class_row
      ON class_row.id = tt.class_id
     AND class_row.school_id = tt.school_id
    LEFT JOIN public.academic_years AS year_row
      ON year_row.id = tt.academic_year_id
     AND year_row.school_id = tt.school_id
    WHERE lesson.teacher_id IS NOT NULL
      AND coalesce(lesson.is_break, false) = false
  LOOP
    PERFORM private.emit_timetable_teacher_notice(
      v_row.school_id,
      v_row.timetable_id,
      v_row.teacher_id,
      'Timetable Updated',
      pg_catalog.format(
        'Your teaching schedule for %s%s was updated. Check My Timetable for your current lesson slots.',
        coalesce(v_row.class_name, 'an active class'),
        CASE WHEN v_row.year_label IS NOT NULL THEN ' (' || v_row.year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_timetable_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_old_status text := lower(pg_catalog.btrim(coalesce(OLD.status, '')));
  v_new_status text := lower(pg_catalog.btrim(coalesce(NEW.status, '')));
  v_class_name text;
  v_year_label text;
  v_teacher_id uuid;
  v_title text;
  v_message text;
BEGIN
  IF v_old_status = v_new_status THEN
    RETURN NEW;
  END IF;

  IF v_new_status <> 'active' AND v_old_status <> 'active' THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(c.name), ''),
    nullif(pg_catalog.btrim(y.year_label), '')
  INTO v_class_name, v_year_label
  FROM (SELECT NEW.class_id, NEW.academic_year_id) AS ref
  LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = NEW.school_id
  LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = NEW.school_id;

  IF v_new_status = 'active' THEN
    v_title := 'Timetable Published';
    v_message := pg_catalog.format(
      'The timetable for %s%s is now Active. Review My Timetable for your teaching slots.',
      coalesce(v_class_name, 'your class'),
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
    );
  ELSE
    v_title := 'Timetable Status Updated';
    v_message := pg_catalog.format(
      'The timetable for %s%s was set to %s.',
      coalesce(v_class_name, 'your class'),
      CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END,
      initcap(coalesce(nullif(v_new_status, ''), 'Inactive'))
    );
  END IF;

  FOR v_teacher_id IN
    SELECT DISTINCT lesson.teacher_id
    FROM public.timetable_lessons AS lesson
    WHERE lesson.timetable_id = NEW.id
      AND lesson.school_id = NEW.school_id
      AND lesson.teacher_id IS NOT NULL
      AND coalesce(lesson.is_break, false) = false
  LOOP
    PERFORM private.emit_timetable_teacher_notice(
      NEW.school_id,
      NEW.id,
      v_teacher_id,
      v_title,
      v_message
    );
  END LOOP;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_bell_period_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_row record;
  v_period_name text;
  v_claim_key text;
BEGIN
  IF OLD.name IS NOT DISTINCT FROM NEW.name
     AND OLD.start_time IS NOT DISTINCT FROM NEW.start_time
     AND OLD.end_time IS NOT DISTINCT FROM NEW.end_time
     AND lower(pg_catalog.btrim(coalesce(OLD.status, '')))
         = lower(pg_catalog.btrim(coalesce(NEW.status, ''))) THEN
    RETURN NEW;
  END IF;

  v_period_name := coalesce(nullif(pg_catalog.btrim(coalesce(NEW.name, '')), ''), 'Bell Period');

  FOR v_row IN
    SELECT DISTINCT
      lesson.school_id,
      lesson.teacher_id
    FROM public.timetable_lessons AS lesson
    JOIN public.timetables AS tt
      ON tt.id = lesson.timetable_id
     AND tt.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(tt.status, ''))) = 'active'
    JOIN public.profiles AS teacher
      ON teacher.id = lesson.teacher_id
     AND teacher.school_id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
     AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
    JOIN public.schools AS school
      ON school.id = lesson.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    WHERE lesson.period_id = NEW.id
      AND lesson.school_id = NEW.school_id
      AND lesson.teacher_id IS NOT NULL
      AND coalesce(lesson.is_break, false) = false
  LOOP
    v_claim_key := pg_catalog.format(
      'period:%s:%s:xact:%s',
      NEW.id::text,
      v_row.teacher_id::text,
      pg_catalog.pg_current_xact_id()::text
    );

    IF private.claim_teacher_notification(v_claim_key) THEN
      INSERT INTO public.notifications (
        school_id, user_id, title, message, type, is_read
      ) VALUES (
        v_row.school_id,
        v_row.teacher_id,
        'Bell Schedule Updated',
        pg_catalog.left(
          pg_catalog.format(
            '%s schedule was updated (%s – %s, status: %s). Review My Timetable for updated lesson times.',
            v_period_name,
            coalesce(NEW.start_time::text, '--:--'),
            coalesce(NEW.end_time::text, '--:--'),
            coalesce(NEW.status, 'Active')
          ),
          240
        ),
        'timetable_update',
        false
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.emit_timetable_teacher_notice(uuid, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_timetable_lessons_insert_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_timetable_lessons_update_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_timetable_lessons_delete_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_timetable_status_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_bell_period_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS timetable_lessons_notify_insert_stmt ON public.timetable_lessons;
CREATE TRIGGER timetable_lessons_notify_insert_stmt
  AFTER INSERT ON public.timetable_lessons
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_timetable_lessons_insert_stmt();

DROP TRIGGER IF EXISTS timetable_lessons_notify_update_stmt ON public.timetable_lessons;
CREATE TRIGGER timetable_lessons_notify_update_stmt
  AFTER UPDATE ON public.timetable_lessons
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_timetable_lessons_update_stmt();

DROP TRIGGER IF EXISTS timetable_lessons_notify_delete_stmt ON public.timetable_lessons;
CREATE TRIGGER timetable_lessons_notify_delete_stmt
  AFTER DELETE ON public.timetable_lessons
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_timetable_lessons_delete_stmt();

DROP TRIGGER IF EXISTS timetables_notify_status_change ON public.timetables;
CREATE TRIGGER timetables_notify_status_change
  AFTER UPDATE OF status ON public.timetables
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_timetable_status_change();

CREATE OR REPLACE FUNCTION private.notify_timetable_deleted_before()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_class_name text;
  v_year_label text;
  v_teacher_id uuid;
BEGIN
  IF lower(pg_catalog.btrim(coalesce(OLD.status, ''))) <> 'active'
     OR OLD.school_id IS NULL THEN
    RETURN OLD;
  END IF;

  SELECT
    nullif(pg_catalog.btrim(c.name), ''),
    nullif(pg_catalog.btrim(y.year_label), '')
  INTO v_class_name, v_year_label
  FROM (SELECT OLD.class_id, OLD.academic_year_id) AS ref
  LEFT JOIN public.classes AS c ON c.id = ref.class_id AND c.school_id = OLD.school_id
  LEFT JOIN public.academic_years AS y ON y.id = ref.academic_year_id AND y.school_id = OLD.school_id;

  FOR v_teacher_id IN
    SELECT DISTINCT lesson.teacher_id
    FROM public.timetable_lessons AS lesson
    WHERE lesson.timetable_id = OLD.id
      AND lesson.school_id = OLD.school_id
      AND lesson.teacher_id IS NOT NULL
      AND coalesce(lesson.is_break, false) = false
  LOOP
    PERFORM private.emit_timetable_teacher_notice(
      OLD.school_id,
      OLD.id,
      v_teacher_id,
      'Timetable Removed',
      pg_catalog.format(
        'The active timetable for %s%s was removed. Check My Timetable for updates.',
        coalesce(v_class_name, 'your class'),
        CASE WHEN v_year_label IS NOT NULL THEN ' (' || v_year_label || ')' ELSE '' END
      )
    );
  END LOOP;

  RETURN OLD;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_timetable_deleted_before() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS timetables_notify_before_delete ON public.timetables;
CREATE TRIGGER timetables_notify_before_delete
  BEFORE DELETE ON public.timetables
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_timetable_deleted_before();

DROP TRIGGER IF EXISTS periods_notify_teachers_on_update ON public.periods;
CREATE TRIGGER periods_notify_teachers_on_update
  AFTER UPDATE OF name, start_time, end_time, status ON public.periods
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_bell_period_change();

-- ============================================================================
-- 3. Class Roster Change Notifications (`class_roster`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.notify_class_teachers_roster_insert_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_group record;
  v_student_name text;
  v_title text;
  v_message text;
BEGIN
  FOR v_group IN
    SELECT
      enr.school_id,
      enr.class_id,
      enr.academic_year_id,
      ta.teacher_id,
      count(DISTINCT enr.student_id)::integer AS student_count,
      min(enr.student_id::text)::uuid AS sample_student_id,
      max(nullif(pg_catalog.btrim(coalesce(c.name, '')), '')) AS class_name,
      max(nullif(pg_catalog.btrim(coalesce(t.name, '')), '')) AS term_name
    FROM inserted_rows AS enr
    JOIN public.academic_years AS ay
      ON ay.id = enr.academic_year_id
     AND ay.school_id = enr.school_id
     AND lower(pg_catalog.btrim(coalesce(ay.status, ''))) = 'active'
    JOIN public.schools AS school
      ON school.id = enr.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    JOIN (
      SELECT DISTINCT school_id, class_id, academic_year_id, teacher_id
      FROM public.teacher_assignments
      WHERE lower(pg_catalog.btrim(coalesce(status, ''))) = 'active'
    ) AS ta
      ON ta.school_id = enr.school_id
     AND ta.class_id = enr.class_id
     AND ta.academic_year_id = enr.academic_year_id
    JOIN public.profiles AS teacher
      ON teacher.id = ta.teacher_id
     AND teacher.school_id = enr.school_id
     AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
     AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
    LEFT JOIN public.classes AS c
      ON c.id = enr.class_id
     AND c.school_id = enr.school_id
    LEFT JOIN public.terms AS t
      ON t.id = enr.term_id
     AND t.school_id = enr.school_id
    WHERE enr.school_id IS NOT NULL
      AND enr.class_id IS NOT NULL
      AND enr.student_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(enr.enrollment_status, 'normal')))
          NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
    GROUP BY enr.school_id, enr.class_id, enr.academic_year_id, ta.teacher_id
  LOOP
    IF v_group.student_count = 1 THEN
      SELECT coalesce(
        nullif(pg_catalog.btrim(profile.full_name), ''),
        nullif(pg_catalog.btrim(student.student_id), ''),
        'A student'
      )
      INTO v_student_name
      FROM public.students AS student
      LEFT JOIN public.profiles AS profile ON profile.id = student.id
      WHERE student.id = v_group.sample_student_id
        AND student.school_id = v_group.school_id;

      v_title := 'Student Joined Your Class';
      v_message := pg_catalog.format(
        '%s joined %s%s.',
        coalesce(v_student_name, 'A student'),
        coalesce(v_group.class_name, 'your class'),
        CASE WHEN v_group.term_name IS NOT NULL THEN ' (' || v_group.term_name || ')' ELSE '' END
      );
    ELSE
      v_title := 'Students Joined Your Class';
      v_message := pg_catalog.format(
        '%s students were enrolled into %s%s.',
        v_group.student_count,
        coalesce(v_group.class_name, 'your class'),
        CASE WHEN v_group.term_name IS NOT NULL THEN ' (' || v_group.term_name || ')' ELSE '' END
      );
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      v_group.school_id,
      v_group.teacher_id,
      v_title,
      pg_catalog.left(v_message, 240),
      'class_roster',
      false
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION private.notify_class_teachers_roster_update_stmt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_group record;
  v_student_name text;
  v_title text;
  v_message text;
BEGIN
  -- Notify teachers whose class lost students (class move or leaving status).
  FOR v_group IN
    SELECT
      o.school_id,
      o.class_id,
      o.academic_year_id,
      ta.teacher_id,
      count(DISTINCT o.student_id)::integer AS student_count,
      min(o.student_id::text)::uuid AS sample_student_id,
      max(nullif(pg_catalog.btrim(coalesce(c.name, '')), '')) AS class_name,
      max(
        CASE
          WHEN n.class_id IS DISTINCT FROM o.class_id THEN 'moved class'
          ELSE lower(pg_catalog.btrim(coalesce(n.enrollment_status, 'updated')))
        END
      ) AS reason_label
    FROM old_rows AS o
    JOIN new_rows AS n ON n.id = o.id
    JOIN public.academic_years AS ay
      ON ay.id = o.academic_year_id
     AND ay.school_id = o.school_id
     AND lower(pg_catalog.btrim(coalesce(ay.status, ''))) = 'active'
    JOIN public.schools AS school
      ON school.id = o.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    JOIN (
      SELECT DISTINCT school_id, class_id, academic_year_id, teacher_id
      FROM public.teacher_assignments
      WHERE lower(pg_catalog.btrim(coalesce(status, ''))) = 'active'
    ) AS ta
      ON ta.school_id = o.school_id
     AND ta.class_id = o.class_id
     AND ta.academic_year_id = o.academic_year_id
    JOIN public.profiles AS teacher
      ON teacher.id = ta.teacher_id
     AND teacher.school_id = o.school_id
     AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
     AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
    LEFT JOIN public.classes AS c
      ON c.id = o.class_id
     AND c.school_id = o.school_id
    WHERE o.school_id IS NOT NULL
      AND o.class_id IS NOT NULL
      AND lower(pg_catalog.btrim(coalesce(o.enrollment_status, 'normal')))
          NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
      AND (
        n.class_id IS DISTINCT FROM o.class_id
        OR lower(pg_catalog.btrim(coalesce(n.enrollment_status, '')))
           IN ('transferred', 'graduated', 'withdrawn', 'dropped')
      )
    GROUP BY o.school_id, o.class_id, o.academic_year_id, ta.teacher_id
  LOOP
    IF v_group.student_count = 1 THEN
      SELECT coalesce(
        nullif(pg_catalog.btrim(profile.full_name), ''),
        nullif(pg_catalog.btrim(student.student_id), ''),
        'A student'
      )
      INTO v_student_name
      FROM public.students AS student
      LEFT JOIN public.profiles AS profile ON profile.id = student.id
      WHERE student.id = v_group.sample_student_id
        AND student.school_id = v_group.school_id;

      v_title := 'Student Left Your Class';
      v_message := pg_catalog.format(
        '%s is no longer active in %s (%s).',
        coalesce(v_student_name, 'A student'),
        coalesce(v_group.class_name, 'your class'),
        v_group.reason_label
      );
    ELSE
      v_title := 'Class Roster Updated';
      v_message := pg_catalog.format(
        '%s students moved out of or left %s.',
        v_group.student_count,
        coalesce(v_group.class_name, 'your class')
      );
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      v_group.school_id,
      v_group.teacher_id,
      v_title,
      pg_catalog.left(v_message, 240),
      'class_roster',
      false
    );
  END LOOP;

  -- Notify teachers of the destination class when active students move classes.
  FOR v_group IN
    SELECT
      n.school_id,
      n.class_id,
      n.academic_year_id,
      ta.teacher_id,
      count(DISTINCT n.student_id)::integer AS student_count,
      min(n.student_id::text)::uuid AS sample_student_id,
      max(nullif(pg_catalog.btrim(coalesce(c.name, '')), '')) AS class_name
    FROM old_rows AS o
    JOIN new_rows AS n ON n.id = o.id
    JOIN public.academic_years AS ay
      ON ay.id = n.academic_year_id
     AND ay.school_id = n.school_id
     AND lower(pg_catalog.btrim(coalesce(ay.status, ''))) = 'active'
    JOIN public.schools AS school
      ON school.id = n.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    JOIN (
      SELECT DISTINCT school_id, class_id, academic_year_id, teacher_id
      FROM public.teacher_assignments
      WHERE lower(pg_catalog.btrim(coalesce(status, ''))) = 'active'
    ) AS ta
      ON ta.school_id = n.school_id
     AND ta.class_id = n.class_id
     AND ta.academic_year_id = n.academic_year_id
    JOIN public.profiles AS teacher
      ON teacher.id = ta.teacher_id
     AND teacher.school_id = n.school_id
     AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
     AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
    LEFT JOIN public.classes AS c
      ON c.id = n.class_id
     AND c.school_id = n.school_id
    WHERE n.school_id IS NOT NULL
      AND n.class_id IS NOT NULL
      AND n.class_id IS DISTINCT FROM o.class_id
      AND lower(pg_catalog.btrim(coalesce(n.enrollment_status, 'normal')))
          NOT IN ('transferred', 'graduated', 'withdrawn', 'dropped')
    GROUP BY n.school_id, n.class_id, n.academic_year_id, ta.teacher_id
  LOOP
    IF v_group.student_count = 1 THEN
      SELECT coalesce(
        nullif(pg_catalog.btrim(profile.full_name), ''),
        nullif(pg_catalog.btrim(student.student_id), ''),
        'A student'
      )
      INTO v_student_name
      FROM public.students AS student
      LEFT JOIN public.profiles AS profile ON profile.id = student.id
      WHERE student.id = v_group.sample_student_id
        AND student.school_id = v_group.school_id;

      v_title := 'Student Joined Your Class';
      v_message := pg_catalog.format(
        '%s was moved into %s.',
        coalesce(v_student_name, 'A student'),
        coalesce(v_group.class_name, 'your class')
      );
    ELSE
      v_title := 'Students Joined Your Class';
      v_message := pg_catalog.format(
        '%s students were moved into %s.',
        v_group.student_count,
        coalesce(v_group.class_name, 'your class')
      );
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      v_group.school_id,
      v_group.teacher_id,
      v_title,
      pg_catalog.left(v_message, 240),
      'class_roster',
      false
    );
  END LOOP;

  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_class_teachers_roster_insert_stmt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_class_teachers_roster_update_stmt() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS student_enrollments_notify_teachers_insert ON public.student_enrollments;
CREATE TRIGGER student_enrollments_notify_teachers_insert
  AFTER INSERT ON public.student_enrollments
  REFERENCING NEW TABLE AS inserted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_class_teachers_roster_insert_stmt();

DROP TRIGGER IF EXISTS student_enrollments_notify_teachers_update ON public.student_enrollments;
CREATE TRIGGER student_enrollments_notify_teachers_update
  AFTER UPDATE ON public.student_enrollments
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION private.notify_class_teachers_roster_update_stmt();

-- ============================================================================
-- 4 & 5. Scheduled Deadlines (`deadline_reminder`) & Parent Message SLA (`parent_message_sla`)
-- ============================================================================
CREATE OR REPLACE FUNCTION private.process_teacher_deadline_and_sla_notifications()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_sent_count integer := 0;
  v_row record;
  v_bucket text;
  v_dedup_key text;
  v_title text;
  v_message text;
BEGIN
  -- Prune old dedup log entries beyond 45 days.
  DELETE FROM private.notification_dispatch_log
  WHERE created_at < now() - interval '45 days';

  -- A. Unsubmitted drafts before active Assessment Periods close (48h = 2d, 24h = 1d)
  FOR v_row IN
    WITH draft_counts AS (
      SELECT
        g.school_id,
        g.assessment_id,
        teacher.id AS teacher_id,
        count(*)::integer AS grade_drafts,
        0::integer AS attendance_drafts
      FROM public.grades AS g
      JOIN public.assessments AS a
        ON a.id = g.assessment_id
       AND a.school_id = g.school_id
      JOIN public.schools AS school
        ON school.id = a.school_id
       AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
      JOIN public.profiles AS teacher
        ON teacher.id = g.created_by
       AND teacher.school_id = g.school_id
       AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
       AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
      WHERE lower(pg_catalog.btrim(coalesce(a.status, ''))) = 'active'
        AND a.end_date IS NOT NULL
        AND (a.end_date - CURRENT_DATE) IN (1, 2)
        AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'drafted'
      GROUP BY g.school_id, g.assessment_id, teacher.id

      UNION ALL

      SELECT
        att.school_id,
        att.assessment_id,
        teacher.id AS teacher_id,
        0::integer AS grade_drafts,
        count(*)::integer AS attendance_drafts
      FROM public.attendance AS att
      JOIN public.assessments AS a
        ON a.id = att.assessment_id
       AND a.school_id = att.school_id
      JOIN public.schools AS school
        ON school.id = a.school_id
       AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
      JOIN public.profiles AS teacher
        ON teacher.id = coalesce(att.teacher_id, att.created_by)
       AND teacher.school_id = att.school_id
       AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
       AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
      WHERE lower(pg_catalog.btrim(coalesce(a.status, ''))) = 'active'
        AND a.end_date IS NOT NULL
        AND (a.end_date - CURRENT_DATE) IN (1, 2)
        AND lower(pg_catalog.btrim(coalesce(att.status, ''))) = 'drafted'
      GROUP BY att.school_id, att.assessment_id, teacher.id
    )
    SELECT
      dc.school_id,
      dc.assessment_id AS window_id,
      dc.teacher_id,
      a.name AS window_name,
      a.end_date,
      (a.end_date - CURRENT_DATE)::integer AS days_left,
      sum(dc.grade_drafts)::integer AS grade_drafts,
      sum(dc.attendance_drafts)::integer AS attendance_drafts
    FROM draft_counts AS dc
    JOIN public.assessments AS a
      ON a.id = dc.assessment_id
     AND a.school_id = dc.school_id
    GROUP BY dc.school_id, dc.assessment_id, dc.teacher_id, a.name, a.end_date
  LOOP
    v_bucket := CASE WHEN v_row.days_left = 1 THEN '24h' ELSE '48h' END;
    v_dedup_key := pg_catalog.format(
      'deadline:assessment:%s:%s:%s',
      v_row.window_id::text,
      v_bucket,
      v_row.teacher_id::text
    );

    IF private.claim_teacher_notification(v_dedup_key) THEN
      v_title := CASE
        WHEN v_row.days_left = 1 THEN '24h Deadline: Assessment Closing Tomorrow'
        ELSE '48h Reminder: Assessment Closing Soon'
      END;
      v_message := pg_catalog.format(
        '%s closes on %s. You still have %s to submit.',
        coalesce(nullif(pg_catalog.btrim(v_row.window_name), ''), 'The active assessment period'),
        v_row.end_date::text,
        pg_catalog.concat_ws(
          ' and ',
          CASE WHEN v_row.grade_drafts > 0 THEN v_row.grade_drafts::text || ' drafted grade sheet(s)' ELSE NULL END,
          CASE WHEN v_row.attendance_drafts > 0 THEN v_row.attendance_drafts::text || ' drafted attendance session(s)' ELSE NULL END
        )
      );

      INSERT INTO public.notifications (
        school_id, user_id, title, message, type, is_read
      ) VALUES (
        v_row.school_id,
        v_row.teacher_id,
        v_title,
        pg_catalog.left(v_message, 240),
        'deadline_reminder',
        false
      );
      v_sent_count := v_sent_count + 1;
    END IF;
  END LOOP;

  -- B. Unsubmitted drafts before active Semesters / Terms close (48h = 2d, 24h = 1d)
  FOR v_row IN
    WITH draft_counts AS (
      SELECT
        g.school_id,
        g.term_id,
        teacher.id AS teacher_id,
        count(*)::integer AS grade_drafts,
        0::integer AS attendance_drafts
      FROM public.grades AS g
      JOIN public.terms AS t
        ON t.id = g.term_id
       AND t.school_id = g.school_id
      JOIN public.schools AS school
        ON school.id = t.school_id
       AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
      JOIN public.profiles AS teacher
        ON teacher.id = g.created_by
       AND teacher.school_id = g.school_id
       AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
       AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
      WHERE lower(pg_catalog.btrim(coalesce(t.status, ''))) = 'active'
        AND t.end_date IS NOT NULL
        AND (t.end_date - CURRENT_DATE) IN (1, 2)
        AND lower(pg_catalog.btrim(coalesce(g.status, ''))) = 'drafted'
      GROUP BY g.school_id, g.term_id, teacher.id

      UNION ALL

      SELECT
        att.school_id,
        att.term_id,
        teacher.id AS teacher_id,
        0::integer AS grade_drafts,
        count(*)::integer AS attendance_drafts
      FROM public.attendance AS att
      JOIN public.terms AS t
        ON t.id = att.term_id
       AND t.school_id = att.school_id
      JOIN public.schools AS school
        ON school.id = t.school_id
       AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
      JOIN public.profiles AS teacher
        ON teacher.id = coalesce(att.teacher_id, att.created_by)
       AND teacher.school_id = att.school_id
       AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
       AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
      WHERE lower(pg_catalog.btrim(coalesce(t.status, ''))) = 'active'
        AND t.end_date IS NOT NULL
        AND (t.end_date - CURRENT_DATE) IN (1, 2)
        AND lower(pg_catalog.btrim(coalesce(att.status, ''))) = 'drafted'
      GROUP BY att.school_id, att.term_id, teacher.id
    )
    SELECT
      dc.school_id,
      dc.term_id AS window_id,
      dc.teacher_id,
      t.name AS window_name,
      t.end_date,
      (t.end_date - CURRENT_DATE)::integer AS days_left,
      sum(dc.grade_drafts)::integer AS grade_drafts,
      sum(dc.attendance_drafts)::integer AS attendance_drafts
    FROM draft_counts AS dc
    JOIN public.terms AS t
      ON t.id = dc.term_id
     AND t.school_id = dc.school_id
    GROUP BY dc.school_id, dc.term_id, dc.teacher_id, t.name, t.end_date
  LOOP
    v_bucket := CASE WHEN v_row.days_left = 1 THEN '24h' ELSE '48h' END;
    v_dedup_key := pg_catalog.format(
      'deadline:term:%s:%s:%s',
      v_row.window_id::text,
      v_bucket,
      v_row.teacher_id::text
    );

    IF private.claim_teacher_notification(v_dedup_key) THEN
      v_title := CASE
        WHEN v_row.days_left = 1 THEN '24h Deadline: Semester Closing Tomorrow'
        ELSE '48h Reminder: Semester Closing Soon'
      END;
      v_message := pg_catalog.format(
        '%s closes on %s. You still have %s awaiting submission.',
        coalesce(nullif(pg_catalog.btrim(v_row.window_name), ''), 'The active semester'),
        v_row.end_date::text,
        pg_catalog.concat_ws(
          ' and ',
          CASE WHEN v_row.grade_drafts > 0 THEN v_row.grade_drafts::text || ' drafted grade sheet(s)' ELSE NULL END,
          CASE WHEN v_row.attendance_drafts > 0 THEN v_row.attendance_drafts::text || ' drafted attendance session(s)' ELSE NULL END
        )
      );

      INSERT INTO public.notifications (
        school_id, user_id, title, message, type, is_read
      ) VALUES (
        v_row.school_id,
        v_row.teacher_id,
        v_title,
        pg_catalog.left(v_message, 240),
        'deadline_reminder',
        false
      );
      v_sent_count := v_sent_count + 1;
    END IF;
  END LOOP;

  -- C. Unanswered Parent Message SLA for Teachers (24h & 48h reminders)
  FOR v_row IN
    SELECT
      pm.id AS message_id,
      pm.school_id,
      pm.subject,
      recipient.recipient_id AS teacher_id,
      coalesce(
        nullif(pg_catalog.btrim(student_profile.full_name), ''),
        'A student'
      ) AS student_name,
      CASE
        WHEN pm.created_at <= now() - interval '48 hours' THEN '48h'
        ELSE '24h'
      END AS sla_bucket
    FROM public.parent_messages AS pm
    JOIN public.schools AS school
      ON school.id = pm.school_id
     AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
    JOIN public.parent_message_recipients AS recipient
      ON recipient.message_id = pm.id
     AND lower(pg_catalog.btrim(coalesce(recipient.recipient_role, ''))) = 'teacher'
    JOIN public.profiles AS teacher
      ON teacher.id = recipient.recipient_id
     AND teacher.school_id = pm.school_id
     AND lower(pg_catalog.btrim(coalesce(teacher.role, ''))) = 'teacher'
     AND lower(pg_catalog.btrim(coalesce(teacher.status, ''))) = 'active'
    LEFT JOIN public.profiles AS student_profile
      ON student_profile.id = pm.student_id
    WHERE lower(pg_catalog.btrim(coalesce(pm.status, ''))) = 'open'
      AND pm.created_at <= now() - interval '24 hours'
      AND pm.created_at >= now() - interval '14 days'
      AND NOT EXISTS (
        SELECT 1
        FROM public.parent_message_replies AS reply
        WHERE reply.message_id = pm.id
          AND reply.author_id <> pm.sender_id
      )
  LOOP
    v_dedup_key := pg_catalog.format(
      'parent_msg_sla:%s:%s:%s',
      v_row.message_id::text,
      v_row.sla_bucket,
      v_row.teacher_id::text
    );

    IF private.claim_teacher_notification(v_dedup_key) THEN
      v_title := CASE
        WHEN v_row.sla_bucket = '48h' THEN 'Overdue Parent Message (48h+)'
        ELSE 'Unanswered Parent Message (24h)'
      END;
      v_message := pg_catalog.format(
        '%s''s parent is waiting for a reply on "%s" (open for %s+).',
        v_row.student_name,
        coalesce(nullif(pg_catalog.btrim(v_row.subject), ''), 'Parent inquiry'),
        v_row.sla_bucket
      );

      INSERT INTO public.notifications (
        school_id, user_id, title, message, type, is_read
      ) VALUES (
        v_row.school_id,
        v_row.teacher_id,
        v_title,
        pg_catalog.left(v_message, 240),
        'parent_message_sla',
        false
      );
      v_sent_count := v_sent_count + 1;
    END IF;
  END LOOP;

  RETURN v_sent_count;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_teacher_deadline_and_sla_notifications()
  FROM PUBLIC, anon, authenticated;

-- Schedule hourly execution via pg_cron when already enabled (avoids Supabase
-- extension privilege hooks throwing 2BP01 inside SQL Editor / migrations).
DO $cron_setup$
DECLARE
  v_existing_job_id bigint;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM pg_catalog.pg_proc AS p
       JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
       WHERE n.nspname = 'cron'
         AND p.proname = 'schedule'
     ) THEN
    SELECT jobid
      INTO v_existing_job_id
    FROM cron.job
    WHERE jobname = 'notify-teacher-deadlines-and-sla';

    IF v_existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_existing_job_id);
    END IF;

    PERFORM cron.schedule(
      'notify-teacher-deadlines-and-sla',
      '0 * * * *',
      'SELECT private.process_teacher_deadline_and_sla_notifications();'
    );
  ELSE
    RAISE NOTICE 'pg_cron is not enabled yet; enable pg_cron in Supabase Database -> Extensions and re-run this schedule block.';
  END IF;
END;
$cron_setup$;

-- Prevent authenticated sessions from forging database-driven teacher alerts.
DROP POLICY IF EXISTS "Only database events create teacher workflow notices"
  ON public.notifications;
CREATE POLICY "Only database events create teacher workflow notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(pg_catalog.btrim(coalesce(type, ''))) NOT IN (
      'teacher_assignment',
      'timetable_update',
      'deadline_reminder',
      'class_roster',
      'parent_message_sla'
    )
    OR pg_catalog.pg_trigger_depth() > 0
  );

COMMIT;
