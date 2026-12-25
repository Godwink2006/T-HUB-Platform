-- Review-only audit patch for parent message lifecycle events.
-- Logs concise event metadata only; it deliberately omits message bodies,
-- attachment paths, and old/new row snapshots.

begin;

create or replace function private.audit_parent_message_row_event()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_school_id uuid;
  v_actor_id uuid;
  v_message_id uuid;
  v_entity_table text := 'parent_messages';
  v_action text;
  v_description text;
  v_metadata jsonb := '{}'::jsonb;
  v_actor_display_name text;
  v_actor_role text;
begin
  if tg_op = 'INSERT' then
    v_school_id := new.school_id;
    v_actor_id := new.sender_id;
    v_message_id := new.id;
    v_action := 'INSERT';
    v_description := 'Parent submitted a message';
    v_metadata := jsonb_build_object(
      'source', 'database_trigger',
      'category', new.category,
      'topic', new.topic
    );
  elsif tg_op = 'DELETE' then
    -- Skip cascaded deletes (for example, a school deletion) so this audit
    -- trigger cannot block a parent-level cascade through the audit FK.
    if pg_trigger_depth() > 1 then
      return null;
    end if;
    v_school_id := old.school_id;
    v_actor_id := coalesce((select auth.uid()), old.sender_id);
    v_message_id := old.id;
    v_action := 'DELETE';
    v_description := 'Parent deleted an open message';
    v_metadata := jsonb_build_object(
      'source', 'database_trigger',
      'category', old.category,
      'topic', old.topic
    );
  elsif tg_op = 'UPDATE' then
    if old.status is not distinct from new.status or new.status <> 'resolved' then
      return null;
    end if;
    v_school_id := new.school_id;
    v_actor_id := (select auth.uid());
    v_message_id := new.id;
    v_action := 'UPDATE';
    v_description := 'Staff marked a parent message resolved';
    v_metadata := jsonb_build_object(
      'source', 'database_trigger',
      'previous_status', old.status,
      'status', new.status
    );
  else
    return null;
  end if;

  if v_school_id is null or v_message_id is null then
    return null;
  end if;

  select nullif(btrim(profile.full_name), ''),
         nullif(lower(btrim(coalesce(profile.role::text, ''))), '')
    into v_actor_display_name, v_actor_role
  from public.profiles as profile
  where profile.id = v_actor_id;

  insert into public.audit_logs (
    school_id,
    actor_id,
    actor_display_name,
    actor_role,
    action,
    module,
    entity_table,
    entity_id,
    description,
    metadata
  ) values (
    v_school_id,
    v_actor_id,
    coalesce(v_actor_display_name, 'System process'),
    coalesce(v_actor_role, 'system'),
    v_action,
    'Parent Messages',
    v_entity_table,
    v_message_id::text,
    v_description,
    v_metadata
  );

  return null;
end;
$function$;

create or replace function private.audit_parent_message_reply_event()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_school_id uuid;
  v_actor_display_name text;
  v_actor_role text;
begin
  select message.school_id
    into v_school_id
  from public.parent_messages as message
  where message.id = new.message_id;

  if v_school_id is null then
    return null;
  end if;

  select nullif(btrim(profile.full_name), ''),
         nullif(lower(btrim(coalesce(profile.role::text, ''))), '')
    into v_actor_display_name, v_actor_role
  from public.profiles as profile
  where profile.id = new.author_id;

  insert into public.audit_logs (
    school_id,
    actor_id,
    actor_display_name,
    actor_role,
    action,
    module,
    entity_table,
    entity_id,
    description,
    metadata
  ) values (
    v_school_id,
    new.author_id,
    coalesce(v_actor_display_name, 'System process'),
    coalesce(v_actor_role, 'system'),
    'INSERT',
    'Parent Messages',
    'parent_message_replies',
    new.id::text,
    'Staff replied to a parent message',
    jsonb_build_object(
      'source', 'database_trigger',
      'message_id', new.message_id
    )
  );

  return null;
end;
$function$;

drop trigger if exists audit_parent_messages_insert_delete
  on public.parent_messages;
create trigger audit_parent_messages_insert_delete
  after insert or delete on public.parent_messages
  for each row execute function private.audit_parent_message_row_event();

drop trigger if exists audit_parent_messages_resolve
  on public.parent_messages;
create trigger audit_parent_messages_resolve
  after update of status on public.parent_messages
  for each row execute function private.audit_parent_message_row_event();

drop trigger if exists audit_parent_message_replies_insert
  on public.parent_message_replies;
create trigger audit_parent_message_replies_insert
  after insert on public.parent_message_replies
  for each row execute function private.audit_parent_message_reply_event();

commit;
