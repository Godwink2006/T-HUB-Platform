-- Append-only subscription history tracking so Control Panel updates to the
-- single row per school in public.subscriptions preserve every plan, status,
-- and renewal change without breaking 1-row-per-school KPI counts.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.subscription_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (
    event_type IN ('created', 'plan_changed', 'renewed', 'status_changed', 'dates_updated')
  ),
  plan text NOT NULL,
  previous_plan text,
  status text NOT NULL,
  previous_status text,
  start_date timestamptz,
  end_date timestamptz,
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS subscription_history_school_recorded_idx
  ON public.subscription_history (school_id, recorded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS subscription_history_subscription_idx
  ON public.subscription_history (subscription_id);

CREATE INDEX IF NOT EXISTS subscription_history_changed_by_idx
  ON public.subscription_history (changed_by);

ALTER TABLE public.subscription_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.subscription_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.subscription_history TO authenticated;
GRANT ALL ON TABLE public.subscription_history TO service_role;

DROP POLICY IF EXISTS "Super admins can read subscription history"
  ON public.subscription_history;
CREATE POLICY "Super admins can read subscription history"
  ON public.subscription_history
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_super_admin()));

DROP POLICY IF EXISTS "School admins can read own school subscription history"
  ON public.subscription_history;
CREATE POLICY "School admins can read own school subscription history"
  ON public.subscription_history
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (
    school_id = (SELECT public.get_user_school_id())
    AND (SELECT public.is_admin())
    AND (SELECT public.is_active_user())
  );

CREATE OR REPLACE FUNCTION private.record_subscription_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET row_security = off
AS $function$
DECLARE
  v_event_type text;
  v_new_plan text := lower(pg_catalog.btrim(coalesce(NEW.plan::text, '')));
  v_old_plan text;
  v_new_status text := lower(pg_catalog.btrim(coalesce(NEW.status::text, '')));
  v_old_status text;
BEGIN
  IF NEW.school_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.subscription_history (
      subscription_id,
      school_id,
      event_type,
      plan,
      previous_plan,
      status,
      previous_status,
      start_date,
      end_date,
      changed_by,
      recorded_at
    ) VALUES (
      NEW.id,
      NEW.school_id,
      'created',
      coalesce(nullif(v_new_plan, ''), 'trial'),
      NULL,
      coalesce(nullif(v_new_status, ''), 'active'),
      NULL,
      NEW.start_date,
      NEW.end_date,
      (SELECT auth.uid()),
      pg_catalog.clock_timestamp()
    );
    RETURN NEW;
  END IF;

  v_old_plan := lower(pg_catalog.btrim(coalesce(OLD.plan::text, '')));
  v_old_status := lower(pg_catalog.btrim(coalesce(OLD.status::text, '')));

  IF v_new_plan IS NOT DISTINCT FROM v_old_plan
     AND v_new_status IS NOT DISTINCT FROM v_old_status
     AND NEW.start_date IS NOT DISTINCT FROM OLD.start_date
     AND NEW.end_date IS NOT DISTINCT FROM OLD.end_date THEN
    RETURN NEW;
  END IF;

  IF v_new_plan IS DISTINCT FROM v_old_plan THEN
    v_event_type := 'plan_changed';
  ELSIF NEW.end_date IS DISTINCT FROM OLD.end_date
        AND (
          OLD.end_date IS NULL
          OR NEW.end_date > OLD.end_date
          OR v_new_status = 'active'
        ) THEN
    v_event_type := 'renewed';
  ELSIF v_new_status IS DISTINCT FROM v_old_status THEN
    v_event_type := 'status_changed';
  ELSE
    v_event_type := 'dates_updated';
  END IF;

  INSERT INTO public.subscription_history (
    subscription_id,
    school_id,
    event_type,
    plan,
    previous_plan,
    status,
    previous_status,
    start_date,
    end_date,
    changed_by,
    recorded_at
  ) VALUES (
    NEW.id,
    NEW.school_id,
    v_event_type,
    coalesce(nullif(v_new_plan, ''), 'trial'),
    nullif(v_old_plan, ''),
    coalesce(nullif(v_new_status, ''), 'active'),
    nullif(v_old_status, ''),
    NEW.start_date,
    NEW.end_date,
    (SELECT auth.uid()),
    pg_catalog.clock_timestamp()
  );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.record_subscription_history()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_record_subscription_history ON public.subscriptions;
CREATE TRIGGER trg_record_subscription_history
  AFTER INSERT OR UPDATE ON public.subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION private.record_subscription_history();

-- Idempotent seed so existing subscriptions already show an initial baseline entry.
INSERT INTO public.subscription_history (
  subscription_id,
  school_id,
  event_type,
  plan,
  previous_plan,
  status,
  previous_status,
  start_date,
  end_date,
  recorded_at
)
SELECT
  sub.id,
  sub.school_id,
  'created',
  coalesce(nullif(lower(pg_catalog.btrim(coalesce(sub.plan::text, ''))), ''), 'trial'),
  NULL,
  coalesce(nullif(lower(pg_catalog.btrim(coalesce(sub.status::text, ''))), ''), 'active'),
  NULL,
  sub.start_date,
  sub.end_date,
  coalesce(sub.created_at, now())
FROM public.subscriptions AS sub
WHERE sub.school_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.subscription_history AS hist
    WHERE hist.subscription_id = sub.id
  );

COMMIT;
