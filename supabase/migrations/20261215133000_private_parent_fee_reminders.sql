ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS target_parent_user_id uuid
    REFERENCES public.profiles (id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS target_student_id uuid
    REFERENCES public.students (id) ON DELETE CASCADE;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'announcements_private_parent_target_pair_check'
      AND conrelid = 'public.announcements'::regclass
  ) THEN
    ALTER TABLE public.announcements
      ADD CONSTRAINT announcements_private_parent_target_pair_check
      CHECK (
        (target_parent_user_id IS NULL AND target_student_id IS NULL)
        OR (target_parent_user_id IS NOT NULL AND target_student_id IS NOT NULL)
      );
  END IF;
END;
$migration$;

CREATE INDEX IF NOT EXISTS announcements_private_parent_recipient_idx
  ON public.announcements (target_parent_user_id, school_id, created_at DESC)
  WHERE target_parent_user_id IS NOT NULL;

-- Keep recipient-specific fee reminders out of other parents' announcement feeds.
DROP POLICY IF EXISTS "parent_portal_announcements_private_recipient_scope"
  ON public.announcements;
CREATE POLICY "parent_portal_announcements_private_recipient_scope"
  ON public.announcements
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    coalesce((SELECT private.current_profile_role()), '') <> 'parent'
    OR target_parent_user_id IS NULL
    OR target_parent_user_id = (SELECT auth.uid())
  );

-- A linked parent can still view a private reminder for their student when that
-- student has no current enrollment, while broad announcements retain the
-- existing active-enrollment restriction.
DROP POLICY IF EXISTS "parent_portal_announcements_active_student_scope"
  ON public.announcements;
CREATE POLICY "parent_portal_announcements_active_student_scope"
  ON public.announcements
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    coalesce((SELECT private.current_profile_role()), '') <> 'parent'
    OR EXISTS (
      SELECT 1
      FROM public.parent_student_links AS link
      WHERE link.parent_user_id = (SELECT auth.uid())
        AND link.school_id = announcements.school_id
        AND lower(btrim(coalesce(link.status, ''))) = 'active'
        AND (
          (
            announcements.target_parent_user_id = (SELECT auth.uid())
            AND link.student_id = announcements.target_student_id
          )
          OR EXISTS (
            SELECT 1
            FROM public.student_enrollments AS enrollment
            WHERE enrollment.student_id = link.student_id
              AND enrollment.school_id = announcements.school_id
              AND lower(btrim(coalesce(enrollment.enrollment_status, 'normal')))
                NOT IN ('graduated', 'transferred')
          )
        )
    )
  );
