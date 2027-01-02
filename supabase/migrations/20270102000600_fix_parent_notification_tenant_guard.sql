-- Fix parent notification mark-read (UPDATE) and delete (DELETE) failures
-- caused by the live RESTRICTIVE tenant_active_guard_update / delete policies
-- calling public.is_school_active(school_id), which compares against
-- profiles.school_id (NULL or single-school on parent accounts).
--
-- Keeps public.is_school_active(school_id) enforced for staff/students, while
-- allowing signed-in parents to mark read and delete their own notifications
-- when they hold an active child link in an active school or for their own
-- parent_link / parent_message_reply inbox notices.

BEGIN;

DROP POLICY IF EXISTS "tenant_active_guard_update" ON public.notifications;
CREATE POLICY "tenant_active_guard_update"
  ON public.notifications
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (
    public.is_school_active(school_id)
    OR (
      lower(pg_catalog.btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
      AND (
        lower(pg_catalog.btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
        OR EXISTS (
          SELECT 1
          FROM public.parent_student_links AS link
          JOIN public.schools AS school
            ON school.id = link.school_id
          WHERE link.parent_user_id = (SELECT auth.uid())
            AND link.school_id = notifications.school_id
            AND lower(pg_catalog.btrim(coalesce(link.status, ''))) = 'active'
            AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
        )
      )
    )
  )
  WITH CHECK (
    public.is_school_active(school_id)
    OR (
      lower(pg_catalog.btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
      AND (
        lower(pg_catalog.btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
        OR EXISTS (
          SELECT 1
          FROM public.parent_student_links AS link
          JOIN public.schools AS school
            ON school.id = link.school_id
          WHERE link.parent_user_id = (SELECT auth.uid())
            AND link.school_id = notifications.school_id
            AND lower(pg_catalog.btrim(coalesce(link.status, ''))) = 'active'
            AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
        )
      )
    )
  );

DROP POLICY IF EXISTS "tenant_active_guard_delete" ON public.notifications;
CREATE POLICY "tenant_active_guard_delete"
  ON public.notifications
  AS RESTRICTIVE
  FOR DELETE
  TO authenticated
  USING (
    public.is_school_active(school_id)
    OR (
      lower(pg_catalog.btrim(coalesce((SELECT private.current_profile_role()), ''))) = 'parent'
      AND (
        lower(pg_catalog.btrim(coalesce(type, ''))) IN ('parent_link', 'parent_message_reply')
        OR EXISTS (
          SELECT 1
          FROM public.parent_student_links AS link
          JOIN public.schools AS school
            ON school.id = link.school_id
          WHERE link.parent_user_id = (SELECT auth.uid())
            AND link.school_id = notifications.school_id
            AND lower(pg_catalog.btrim(coalesce(link.status, ''))) = 'active'
            AND lower(pg_catalog.btrim(coalesce(school.status, ''))) = 'active'
        )
      )
    )
  );

COMMIT;
