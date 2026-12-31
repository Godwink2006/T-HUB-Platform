-- Remove maintenance_mode blocking flag from cp_platform_settings and runtime config RPC.
-- Keeps global announcement banner fields intact so portals only display informational notices.

begin;

alter table public.cp_platform_settings
  drop column if exists maintenance_mode;

create or replace function public.get_platform_runtime_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    (
      select jsonb_build_object(
        'platform_name', coalesce(nullif(btrim(s.platform_name), ''), 'T-HUB'),
        'support_email', s.support_email,
        'support_phone', s.support_phone,
        'billing_email', s.billing_email,
        'support_hours', s.support_hours,
        'default_school_plan', coalesce(s.default_school_plan, 'trial'),
        'default_trial_days', coalesce(s.default_trial_days, 30),
        'renewal_warning_days', coalesce(s.renewal_warning_days, 7),
        'grace_period_days', coalesce(s.grace_period_days, 0),
        'auto_deactivate_expired_schools', coalesce(s.auto_deactivate_expired_schools, true),
        'feedback_submissions_enabled', coalesce(s.feedback_submissions_enabled, true),
        'default_max_upload_mb', coalesce(s.default_max_upload_mb, 10),
        'legal_notice_version', coalesce(nullif(btrim(s.legal_notice_version), ''), '2026.1'),
        'platform_banner_enabled', coalesce(s.platform_banner_enabled, false),
        'platform_banner_tone', coalesce(s.platform_banner_tone, 'info'),
        'platform_banner_title', s.platform_banner_title,
        'platform_banner_message', s.platform_banner_message
      )
      from public.cp_platform_settings as s
      where s.id = 'global'
      limit 1
    ),
    jsonb_build_object(
      'platform_name', 'T-HUB',
      'support_email', null,
      'support_phone', null,
      'billing_email', null,
      'support_hours', null,
      'default_school_plan', 'trial',
      'default_trial_days', 30,
      'renewal_warning_days', 7,
      'grace_period_days', 0,
      'auto_deactivate_expired_schools', true,
      'feedback_submissions_enabled', true,
      'default_max_upload_mb', 10,
      'legal_notice_version', '2026.1',
      'platform_banner_enabled', false,
      'platform_banner_tone', 'info',
      'platform_banner_title', null,
      'platform_banner_message', null
    )
  );
$function$;

revoke all on function public.get_platform_runtime_config() from public;
grant execute on function public.get_platform_runtime_config() to anon, authenticated;

commit;
