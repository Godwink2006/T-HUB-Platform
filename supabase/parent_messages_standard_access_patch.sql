-- Review-only patch for parent message subscription access.
-- Keeps existing permissive policies and staff message workflows in place.
-- Apply only after reviewing the live helper and policy definitions.

begin;

-- Require a parent submitting a message to still have an active link, a
-- Standard-or-higher plan, and an active school. Check school status directly
-- because is_school_active() compares against profiles.school_id, which is not
-- sufficient for parents linked to more than one school.
create or replace function private.guard_parent_message_standard_access()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_sender_role text;
begin
  select lower(btrim(coalesce(profile.role, '')))
    into v_sender_role
  from public.profiles as profile
  where profile.id = new.sender_id;

  if v_sender_role <> 'parent' then
    return new;
  end if;

  if (select auth.uid()) is distinct from new.sender_id then
    raise exception 'You can only send a message as your own parent account.'
      using errcode = '42501';
  end if;

  if not private.parent_portal_can_access_student(new.student_id) then
    raise exception 'Parent messages require an active student link and a Standard or higher school plan.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.students as student
    join public.schools as school on school.id = student.school_id
    where student.id = new.student_id
      and student.school_id = new.school_id
      and lower(btrim(coalesce(school.status, ''))) = 'active'
  ) then
    raise exception 'Parent messages are unavailable because this school is not active.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;




drop trigger if exists parent_messages_parent_standard_access_guard
  on public.parent_messages;
create trigger parent_messages_parent_standard_access_guard
  before insert on public.parent_messages
  for each row execute function private.guard_parent_message_standard_access();

-- Reply and resolve RPCs are SECURITY DEFINER, so require an active school at
-- the database write boundary instead of relying on frontend checks.
create or replace function private.guard_parent_message_reply_active_school()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_school_id uuid;
begin
  select message.school_id
    into v_school_id
  from public.parent_messages as message
  where message.id = new.message_id;

  if v_school_id is null
     or public.is_school_active(v_school_id) is distinct from true then
    raise exception 'Replies are unavailable because this school is not active.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

drop trigger if exists parent_message_replies_active_school_guard
  on public.parent_message_replies;
create trigger parent_message_replies_active_school_guard
  before insert on public.parent_message_replies
  for each row execute function private.guard_parent_message_reply_active_school();

create or replace function private.guard_parent_message_resolve_active_school()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
begin
  if new.status is distinct from old.status
     and public.is_school_active(old.school_id) is distinct from true then
    raise exception 'Messages cannot be resolved because this school is not active.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

drop trigger if exists parent_messages_active_school_status_guard
  on public.parent_messages;
create trigger parent_messages_active_school_status_guard
  before update of status on public.parent_messages
  for each row execute function private.guard_parent_message_resolve_active_school();

-- Parent access to existing messages and related rows follows the same
-- linked-student + subscription rule. Non-parent staff access remains governed
-- by the existing participant policies.
drop policy if exists parent_messages_parent_standard_select_guard
  on public.parent_messages;
create policy parent_messages_parent_standard_select_guard
  on public.parent_messages as restrictive for select to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or private.parent_portal_can_access_student(student_id)
  );

drop policy if exists parent_messages_parent_standard_delete_guard
  on public.parent_messages;
create policy parent_messages_parent_standard_delete_guard
  on public.parent_messages as restrictive for delete to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or private.parent_portal_can_access_student(student_id)
  );

drop policy if exists parent_message_recipients_parent_standard_select_guard
  on public.parent_message_recipients;
create policy parent_message_recipients_parent_standard_select_guard
  on public.parent_message_recipients as restrictive for select to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or exists (
      select 1
      from public.parent_messages as message
      where message.id = message_id
        and private.parent_portal_can_access_student(message.student_id)
    )
  );

drop policy if exists parent_message_replies_parent_standard_select_guard
  on public.parent_message_replies;
create policy parent_message_replies_parent_standard_select_guard
  on public.parent_message_replies as restrictive for select to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or exists (
      select 1
      from public.parent_messages as message
      where message.id = message_id
        and private.parent_portal_can_access_student(message.student_id)
    )
  );

drop policy if exists parent_message_attachments_parent_standard_select_guard
  on public.parent_message_attachments;
create policy parent_message_attachments_parent_standard_select_guard
  on public.parent_message_attachments as restrictive for select to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or exists (
      select 1
      from public.parent_messages as message
      where message.id = message_id
        and private.parent_portal_can_access_student(message.student_id)
    )
  );

-- Restrict parent attachment uploads to linked students at active schools with
-- Standard access. Existing staff read behavior remains unchanged.
drop policy if exists parent_message_attachment_parent_standard_upload_guard
  on storage.objects;
create policy parent_message_attachment_parent_standard_upload_guard
  on storage.objects as restrictive for insert to authenticated
  with check (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or (
      bucket_id = 'parent-message-attachments'
      and split_part(name, '/', 2) = (select auth.uid())::text
      and exists (
        select 1
        from public.parent_student_links as link
        join public.students as student
          on student.id = link.student_id
         and student.school_id = link.school_id
        join public.schools as school on school.id = link.school_id
        where link.student_id::text = split_part(name, '/', 1)
          and link.parent_user_id = (select auth.uid())
          and link.status = 'active'
          and lower(btrim(coalesce(school.status, ''))) = 'active'
          and private.parent_portal_can_access_student(link.student_id)
      )
    )
  );

drop policy if exists parent_message_attachment_parent_standard_read_guard
  on storage.objects;
create policy parent_message_attachment_parent_standard_read_guard
  on storage.objects as restrictive for select to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or exists (
      select 1
      from public.parent_message_attachments as attachment
      join public.parent_messages as message on message.id = attachment.message_id
      where attachment.object_path = storage.objects.name
        and storage.objects.bucket_id = 'parent-message-attachments'
        and private.parent_portal_can_access_student(message.student_id)
    )
  );

drop policy if exists parent_message_attachment_parent_standard_delete_guard
  on storage.objects;
create policy parent_message_attachment_parent_standard_delete_guard
  on storage.objects as restrictive for delete to authenticated
  using (
    not exists (
      select 1 from public.profiles as profile
      where profile.id = (select auth.uid())
        and lower(btrim(coalesce(profile.role, ''))) = 'parent'
    )
    or (
      bucket_id = 'parent-message-attachments'
      and split_part(name, '/', 2) = (select auth.uid())::text
      and exists (
        select 1
        from public.parent_student_links as link
        join public.students as student
          on student.id = link.student_id
         and student.school_id = link.school_id
        join public.schools as school on school.id = link.school_id
        where link.student_id::text = split_part(name, '/', 1)
          and link.parent_user_id = (select auth.uid())
          and link.status = 'active'
          and lower(btrim(coalesce(school.status, ''))) = 'active'
          and private.parent_portal_can_access_student(link.student_id)
      )
    )
  );

commit;
