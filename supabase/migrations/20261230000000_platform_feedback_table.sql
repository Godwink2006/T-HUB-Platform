-- Platform Feedback Table & Always-Open Submission / Super-Admin-Only Review RLS
-- 1. Creates public.feedback so any signed-in user (regardless of school active status
--    or subscription tier) can submit feedback at any time.
-- 2. Restricts SELECT, UPDATE, and DELETE strictly to verified Super Admins
--    via (SELECT public.is_super_admin()) so non-super-admins cannot view any rows.
-- 3. Indexes all foreign keys and common Super Admin triage sort/filter paths.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  school_id uuid REFERENCES public.schools(id) ON DELETE SET NULL,
  submitter_name text NOT NULL CHECK (char_length(btrim(submitter_name)) BETWEEN 1 AND 150),
  submitter_email text CHECK (submitter_email IS NULL OR char_length(btrim(submitter_email)) <= 254),
  submitter_role text NOT NULL DEFAULT 'staff' CHECK (char_length(btrim(submitter_role)) BETWEEN 1 AND 50),
  school_name_snapshot text CHECK (school_name_snapshot IS NULL OR char_length(btrim(school_name_snapshot)) <= 200),
  category text NOT NULL DEFAULT 'general' CHECK (
    category IN ('bug', 'feature', 'ui_ux', 'performance', 'question', 'general')
  ),
  priority text NOT NULL DEFAULT 'normal' CHECK (
    priority IN ('low', 'normal', 'high', 'urgent')
  ),
  rating smallint CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
  page_area text CHECK (page_area IS NULL OR char_length(btrim(page_area)) <= 120),
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 160),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 5 AND 4000),
  page_url text CHECK (page_url IS NULL OR char_length(page_url) <= 500),
  status text NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'in_review', 'planned', 'resolved', 'closed')
  ),
  admin_notes text CHECK (admin_notes IS NULL OR char_length(admin_notes) <= 2000),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS feedback_created_at_idx
  ON public.feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS feedback_status_created_idx
  ON public.feedback (status, created_at DESC);

CREATE INDEX IF NOT EXISTS feedback_category_created_idx
  ON public.feedback (category, created_at DESC);

CREATE INDEX IF NOT EXISTS feedback_user_id_idx
  ON public.feedback (user_id);

CREATE INDEX IF NOT EXISTS feedback_school_id_idx
  ON public.feedback (school_id);

CREATE INDEX IF NOT EXISTS feedback_reviewed_by_idx
  ON public.feedback (reviewed_by);

CREATE OR REPLACE FUNCTION private.touch_feedback_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := pg_catalog.now();
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.admin_notes IS DISTINCT FROM OLD.admin_notes THEN
    IF NEW.reviewed_by IS NULL OR NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.reviewed_by := (SELECT auth.uid());
    END IF;
    IF NEW.reviewed_at IS NULL OR NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.reviewed_at := pg_catalog.now();
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.touch_feedback_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_feedback_touch_updated_at ON public.feedback;
CREATE TRIGGER trg_feedback_touch_updated_at
  BEFORE UPDATE ON public.feedback
  FOR EACH ROW
  EXECUTE FUNCTION private.touch_feedback_updated_at();

ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.feedback FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.feedback TO authenticated;

-- Always open for any signed-in user regardless of school status or subscription plan.
-- Non-super-admins cannot pre-populate admin triage columns or another school's ID.
DROP POLICY IF EXISTS "feedback_insert_authenticated" ON public.feedback;
CREATE POLICY "feedback_insert_authenticated"
  ON public.feedback
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND user_id = (SELECT auth.uid())
    AND status = 'new'
    AND admin_notes IS NULL
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND (
      (SELECT public.is_super_admin())
      OR school_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.school_id = feedback.school_id
      )
    )
  );

-- Only Super Admins can view submitted feedback rows.
DROP POLICY IF EXISTS "feedback_select_super_admin" ON public.feedback;
CREATE POLICY "feedback_select_super_admin"
  ON public.feedback
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_super_admin()));

-- Only Super Admins can triage/update status and internal review notes.
DROP POLICY IF EXISTS "feedback_update_super_admin" ON public.feedback;
CREATE POLICY "feedback_update_super_admin"
  ON public.feedback
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.is_super_admin()))
  WITH CHECK ((SELECT public.is_super_admin()));

-- Only Super Admins can delete feedback entries.
DROP POLICY IF EXISTS "feedback_delete_super_admin" ON public.feedback;
CREATE POLICY "feedback_delete_super_admin"
  ON public.feedback
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((SELECT public.is_super_admin()));

COMMIT;
