-- Enforce expanded cp_platform_settings across database cron, feedback RLS,
-- message attachment upload caps, and safe runtime configuration reads.

begin;

create schema if not exists private;

alter table public.cp_platform_settings
  add column if not exists support_phone text,
  add column if not exists billing_email text,
  add column if not exists support_hours text,
  add column if not exists renewal_warning_days integer not null default 7,
  add column if not exists grace_period_days integer not null default 0,
  add column if not exists auto_deactivate_expired_schools boolean not null default true,
  add column if not exists feedback_submissions_enabled boolean not null default true,
  add column if not exists default_max_upload_mb integer not null default 10,
  add column if not exists legal_notice_version text,
  add column if not exists platform_banner_enabled boolean not null default false,
  add column if not exists platform_banner_tone text not null default 'info',
  add column if not exists platform_banner_title text,
  add column if not exists platform_banner_message text;

-- 1. Safe runtime config RPC readable by anon (login/legal pages) and authenticated users
--    without exposing internal admin/audit fields on cp_platform_settings.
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

-- 2. Enforce auto_deactivate_expired_schools + grace_period_days in the cron job
create or replace function public.deactivate_schools_with_expired_latest_subscription()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  deactivated_count integer := 0;
  v_auto_deactivate boolean := true;
  v_grace_days integer := 0;
begin
  select
    coalesce(s.auto_deactivate_expired_schools, true),
    greatest(coalesce(s.grace_period_days, 0), 0)
  into v_auto_deactivate, v_grace_days
  from public.cp_platform_settings as s
  where s.id = 'global';

  if not coalesce(v_auto_deactivate, true) then
    return 0;
  end if;

  with latest_subscriptions as (
    select distinct on (subscription.school_id)
      subscription.school_id,
      subscription.status,
      subscription.end_date
    from public.subscriptions as subscription
    where subscription.school_id is not null
    order by subscription.school_id,
      subscription.created_at desc nulls last,
      subscription.id desc
  )
  update public.schools as school
  set status = 'Inactive'
  from latest_subscriptions as latest
  where latest.school_id = school.id
    and school.status is distinct from 'Inactive'
    and (
      lower(coalesce(latest.status::text, '')) = 'expired'
      or (
        latest.end_date is not null
        and (latest.end_date + make_interval(days => greatest(coalesce(v_grace_days, 0), 0))) < current_date
      )
    );

  get diagnostics deactivated_count = row_count;
  return deactivated_count;
end;
$$;

revoke all on function public.deactivate_schools_with_expired_latest_subscription()
  from public, anon, authenticated;

-- 3. Enforce feedback_submissions_enabled in public.feedback RLS insert policy
do $$
begin
  if to_regclass('public.feedback') is not null then
    drop policy if exists "feedback_insert_authenticated" on public.feedback;
    create policy "feedback_insert_authenticated"
      on public.feedback
      as permissive
      for insert
      to authenticated
      with check (
        (select auth.uid()) is not null
        and user_id = (select auth.uid())
        and status = 'new'
        and admin_notes is null
        and reviewed_by is null
        and reviewed_at is null
        and (
          (select public.is_super_admin())
          or (
            coalesce(
              (
                select s.feedback_submissions_enabled
                from public.cp_platform_settings as s
                where s.id = 'global'
                limit 1
              ),
              true
            ) = true
            and (
              school_id is null
              or exists (
                select 1
                from public.profiles as p
                where p.id = (select auth.uid())
                  and p.school_id = feedback.school_id
              )
            )
          )
        )
      );
  end if;
end;
$$;

-- 4. Enforce dynamic default_max_upload_mb on parent_message_attachments
create or replace function private.enforce_parent_attachment_max_mb()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_limit_mb integer := 10;
  v_limit_bytes bigint;
begin
  select least(greatest(coalesce(s.default_max_upload_mb, 10), 1), 50)
  into v_limit_mb
  from public.cp_platform_settings as s
  where s.id = 'global'
  limit 1;

  v_limit_mb := coalesce(v_limit_mb, 10);
  v_limit_bytes := v_limit_mb::bigint * 1048576;

  if new.size_bytes is null or new.size_bytes < 1 or new.size_bytes > v_limit_bytes then
    raise exception 'Attachment exceeds the platform upload limit of % MB.', v_limit_mb
      using errcode = '22023';
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_parent_attachment_max_mb() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.parent_message_attachments') is not null then
    alter table public.parent_message_attachments
      drop constraint if exists parent_message_attachments_size_bytes_check;

    alter table public.parent_message_attachments
      add constraint parent_message_attachments_size_bytes_check
      check (size_bytes between 1 and 52428800);

    drop trigger if exists trg_enforce_parent_attachment_max_mb on public.parent_message_attachments;
    create trigger trg_enforce_parent_attachment_max_mb
      before insert or update of size_bytes on public.parent_message_attachments
      for each row
      execute function private.enforce_parent_attachment_max_mb();
  end if;
end;
$$;

commit;
