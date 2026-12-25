-- Review-only patch for active-school writes and compact audit events on
-- public.parent_contacts. Existing access policy and read access are retained.

begin;

-- Keep the existing admin/accountant policy as the permissive authorization
-- rule. These restrictive policies add the active-school requirement only to
-- writes, so an inactive school remains able to read its saved contacts.
drop policy if exists parent_contacts_active_school_insert_guard
  on public.parent_contacts;
create policy parent_contacts_active_school_insert_guard
  on public.parent_contacts as restrictive for insert to authenticated
  with check (public.is_school_active(school_id));

drop policy if exists parent_contacts_active_school_update_guard
  on public.parent_contacts;
create policy parent_contacts_active_school_update_guard
  on public.parent_contacts as restrictive for update to authenticated
  using (public.is_school_active(school_id))
  with check (public.is_school_active(school_id));

drop policy if exists parent_contacts_active_school_delete_guard
  on public.parent_contacts;
create policy parent_contacts_active_school_delete_guard
  on public.parent_contacts as restrictive for delete to authenticated
  using (public.is_school_active(school_id));

create or replace function private.audit_parent_contact_event()
returns trigger
language plpgsql
security definer
set search_path = ''
set row_security = off
as $function$
declare
  v_school_id uuid;
  v_student_id uuid;
  v_contact_id uuid;
  v_actor_id uuid := (select auth.uid());
  v_actor_display_name text;
  v_actor_role text;
  v_action text;
  v_description text;
  v_relationship text;
  v_changed_fields text[] := array[]::text[];
begin
  if tg_op = 'INSERT' then
    v_school_id := new.school_id;
    v_student_id := new.student_id;
    v_contact_id := new.id;
    v_action := 'INSERT';
    v_description := 'Staff added an offline parent contact';
    v_relationship := new.relationship;
    v_changed_fields := array['student_id', 'relationship'];
  elsif tg_op = 'UPDATE' then
    v_school_id := new.school_id;
    v_student_id := new.student_id;
    v_contact_id := new.id;
    v_action := 'UPDATE';
    v_description := 'Staff updated an offline parent contact';
    v_relationship := new.relationship;
    v_changed_fields := array_remove(array[
      case when old.school_id is distinct from new.school_id then 'school_id' end,
      case when old.student_id is distinct from new.student_id then 'student_id' end,
      case when old.full_name is distinct from new.full_name then 'full_name' end,
      case when old.phone is distinct from new.phone then 'phone' end,
      case when old.relationship is distinct from new.relationship then 'relationship' end,
      case when old.address is distinct from new.address then 'address' end,
      case when old.notes is distinct from new.notes then 'notes' end
    ]::text[], null);
    if cardinality(v_changed_fields) = 0 then
      return null;
    end if;
  elsif tg_op = 'DELETE' then
    -- Do not log cascade deletes caused by removing a student or school.
    if pg_trigger_depth() > 1 then
      return null;
    end if;
    v_school_id := old.school_id;
    v_student_id := old.student_id;
    v_contact_id := old.id;
    v_action := 'DELETE';
    v_description := 'Staff removed an offline parent contact';
    v_relationship := old.relationship;
    v_changed_fields := array['contact_record'];
  else
    return null;
  end if;

  if v_school_id is null or v_contact_id is null then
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
    'Parents',
    'parent_contacts',
    v_contact_id::text,
    v_description,
    jsonb_build_object(
      'source', 'database_trigger',
      'student_id', v_student_id,
      'relationship', v_relationship,
      'changed_fields', to_jsonb(v_changed_fields)
    )
  );

  return null;
end;
$function$;

drop trigger if exists audit_log_parent_contacts
  on public.parent_contacts;
create trigger audit_log_parent_contacts
  after insert or update or delete on public.parent_contacts
  for each row execute function private.audit_parent_contact_event();

commit;
