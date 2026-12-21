-- Notify parents whenever they are linked to or unlinked from a student.
-- Inserts directly into public.notifications inside the transaction so the
-- parent receives both an in-app alert and a Web Push via send-push-notification.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.notify_parent_student_link_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_old_status text;
  v_new_status text;
  v_notify_linked boolean := false;
  v_notify_unlinked boolean := false;
  v_old_parent_unlinked boolean := false;
  v_student_name text;
  v_student_code text;
  v_school_name text;
  v_student_label text;
  v_school_label text;
  v_relationship text;
  v_linked_message text;
  v_unlinked_message text;
BEGIN
  IF NEW.student_id IS NULL OR NEW.school_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_old_status := CASE
    WHEN TG_OP = 'UPDATE' THEN lower(btrim(coalesce(OLD.status, '')))
    ELSE ''
  END;
  v_new_status := lower(btrim(coalesce(NEW.status, '')));

  IF TG_OP = 'INSERT' THEN
    v_notify_linked := (v_new_status = 'active' AND NEW.parent_user_id IS NOT NULL);
  ELSIF TG_OP = 'UPDATE' THEN
    IF v_new_status = 'active'
       AND NEW.parent_user_id IS NOT NULL
       AND (v_old_status <> 'active' OR OLD.parent_user_id IS DISTINCT FROM NEW.parent_user_id) THEN
      v_notify_linked := true;
    END IF;

    IF v_old_status = 'active' AND v_new_status = 'revoked' AND NEW.parent_user_id IS NOT NULL THEN
      v_notify_unlinked := true;
    ELSIF v_old_status = 'active'
       AND v_new_status = 'active'
       AND OLD.parent_user_id IS NOT NULL
       AND OLD.parent_user_id IS DISTINCT FROM NEW.parent_user_id THEN
      v_old_parent_unlinked := true;
    END IF;
  END IF;

  IF NOT (v_notify_linked OR v_notify_unlinked OR v_old_parent_unlinked) THEN
    RETURN NEW;
  END IF;

  SELECT
    nullif(btrim(student_profile.full_name), ''),
    nullif(btrim(student.student_id), ''),
    nullif(btrim(school.school_name), '')
  INTO v_student_name, v_student_code, v_school_name
  FROM public.schools AS school
  LEFT JOIN public.students AS student
    ON student.id = NEW.student_id
   AND student.school_id = NEW.school_id
  LEFT JOIN public.profiles AS student_profile
    ON student_profile.id = NEW.student_id
  WHERE school.id = NEW.school_id;

  IF v_student_name IS NOT NULL AND v_student_code IS NOT NULL THEN
    v_student_label := v_student_name || ' (' || v_student_code || ')';
  ELSE
    v_student_label := coalesce(v_student_name, v_student_code, 'your student');
  END IF;

  v_school_label := coalesce(v_school_name, 'the school');
  v_relationship := nullif(btrim(coalesce(NEW.relationship, '')), '');

  IF v_notify_linked THEN
    IF lower(coalesce(v_relationship, '')) IN ('parent', 'guardian') THEN
      v_linked_message := pg_catalog.format(
        'You have been linked as %s to %s at %s.',
        initcap(lower(v_relationship)),
        v_student_label,
        v_school_label
      );
    ELSE
      v_linked_message := pg_catalog.format(
        'You have been linked to %s at %s.',
        v_student_label,
        v_school_label
      );
    END IF;

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      NEW.school_id,
      NEW.parent_user_id,
      'Student Linked to Your Account',
      v_linked_message,
      'parent_link',
      false
    );
  END IF;

  IF v_notify_unlinked OR v_old_parent_unlinked THEN
    v_unlinked_message := pg_catalog.format(
      'Your parent portal link to %s at %s has been removed.',
      v_student_label,
      v_school_label
    );

    INSERT INTO public.notifications (
      school_id, user_id, title, message, type, is_read
    ) VALUES (
      NEW.school_id,
      CASE WHEN v_notify_unlinked THEN NEW.parent_user_id ELSE OLD.parent_user_id END,
      'Student Access Removed',
      v_unlinked_message,
      'parent_link',
      false
    );
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_parent_student_link_change()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS parent_student_links_notify_change
  ON public.parent_student_links;
CREATE TRIGGER parent_student_links_notify_change
  AFTER INSERT OR UPDATE ON public.parent_student_links
  FOR EACH ROW
  EXECUTE FUNCTION private.notify_parent_student_link_change();

-- Prevent client sessions from forging parent link notifications directly.
DROP POLICY IF EXISTS "Only database events create parent link notices"
  ON public.notifications;
CREATE POLICY "Only database events create parent link notices"
  ON public.notifications
  AS RESTRICTIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    lower(btrim(coalesce(type, ''))) <> 'parent_link'
    OR pg_catalog.pg_trigger_depth() > 0
  );

-- Let parents read, mark read, and delete notifications addressed directly to
-- their account across linked schools and after a student link is revoked.
DROP POLICY IF EXISTS "Parents can view their own link and reply notifications"
  ON public.notifications;
CREATE POLICY "Parents can view their own link and reply notifications"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND lower(btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
    AND (
      lower(btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
      OR EXISTS (
        SELECT 1
        FROM public.parent_student_links AS link
        WHERE link.parent_user_id = (SELECT auth.uid())
          AND link.school_id = notifications.school_id
          AND link.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "Parents can update their own link and reply notifications"
  ON public.notifications;
CREATE POLICY "Parents can update their own link and reply notifications"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND lower(btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
    AND (
      lower(btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
      OR EXISTS (
        SELECT 1
        FROM public.parent_student_links AS link
        WHERE link.parent_user_id = (SELECT auth.uid())
          AND link.school_id = notifications.school_id
          AND link.status = 'active'
      )
    )
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND lower(btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
    AND (
      lower(btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
      OR EXISTS (
        SELECT 1
        FROM public.parent_student_links AS link
        WHERE link.parent_user_id = (SELECT auth.uid())
          AND link.school_id = notifications.school_id
          AND link.status = 'active'
      )
    )
  );

DROP POLICY IF EXISTS "Parents can delete their own link and reply notifications"
  ON public.notifications;
CREATE POLICY "Parents can delete their own link and reply notifications"
  ON public.notifications
  FOR DELETE
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND lower(btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
    AND (
      lower(btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
      OR EXISTS (
        SELECT 1
        FROM public.parent_student_links AS link
        WHERE link.parent_user_id = (SELECT auth.uid())
          AND link.school_id = notifications.school_id
          AND link.status = 'active'
      )
    )
  );

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication
    WHERE pubname = 'supabase_realtime'
  )
  AND to_regclass('public.notifications') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication_tables AS publication_table
    WHERE publication_table.pubname = 'supabase_realtime'
      AND publication_table.schemaname = 'public'
      AND publication_table.tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END;
$migration$;
