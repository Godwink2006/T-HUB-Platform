

drop function if exists public.copy_fee_structure_to_active_year(uuid);
drop function if exists private.copy_fee_structure_to_active_year_internal(uuid);

create or replace function private.copy_fee_structure_to_active_year_internal(
  p_fee_structure_id uuid,
  p_target_term_id uuid default null
)
returns table (
  fee_structure_id uuid,
  replaced_structures integer,
  copied_items integer
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_school_id uuid;
  v_role text;
  v_source_school_id uuid;
  v_class_id uuid;
  v_source_term_id uuid;
  v_source_term_name text;
  v_total_amount numeric;
  v_currency_code text;
  v_active_year_id uuid;
  v_active_year_count integer;
  v_target_term_id uuid;
  v_new_structure_id uuid;
  v_replaced_structures integer := 0;
  v_copied_items integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in before copying a fee structure.' using errcode = '42501';
  end if;

  select profile.school_id, coalesce(lower(profile.role), '')
  into v_school_id, v_role
  from public.profiles as profile
  where profile.id = (select auth.uid());

  if v_school_id is null or v_role <> 'admin' then
    raise exception 'Only a school administrator can copy a fee structure.' using errcode = '42501';
  end if;

  select
    fs.school_id,
    fs.class_id,
    fs.term_id,
    t.name,
    fs.total_amount,
    coalesce(nullif(btrim(fs.currency_code), ''), 'LRD')
  into
    v_source_school_id,
    v_class_id,
    v_source_term_id,
    v_source_term_name,
    v_total_amount,
    v_currency_code
  from public.fee_structures as fs
  left join public.terms as t
    on t.id = fs.term_id
   and t.school_id = fs.school_id
  where fs.id = p_fee_structure_id;

  if not found or v_source_school_id is distinct from v_school_id then
    raise exception 'The fee structure was not found in your school.' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.classes as c
    where c.id = v_class_id
      and c.school_id = v_school_id
  ) then
    raise exception 'The fee structure must reference a class in your school.' using errcode = '23503';
  end if;

  select count(*)::integer, (array_agg(year.id))[1]
  into v_active_year_count, v_active_year_id
  from public.academic_years as year
  where year.school_id = v_school_id
    and lower(btrim(year.status)) = 'active';

  if v_active_year_count <> 1 then
    raise exception 'Your school must have exactly one active academic year.' using errcode = '23514';
  end if;

  if p_target_term_id is not null then
    select term.id
    into v_target_term_id
    from public.terms as term
    where term.id = p_target_term_id
      and term.school_id = v_school_id
      and term.academic_year_id = v_active_year_id;

    if v_target_term_id is null then
      raise exception 'The selected target semester was not found in the active academic year.'
        using errcode = '23503';
    end if;
  else
    select term.id
    into v_target_term_id
    from public.terms as term
    where term.school_id = v_school_id
      and term.academic_year_id = v_active_year_id
      and (
        term.id = v_source_term_id
        or lower(btrim(term.name)) = lower(btrim(coalesce(v_source_term_name, '')))
      )
    order by (term.id = v_source_term_id) desc, (lower(btrim(term.status)) = 'active') desc, term.id asc
    limit 1;

    if v_target_term_id is null then
      raise exception 'No matching semester (%) was found in the active academic year.',
        coalesce(v_source_term_name, 'unknown')
        using errcode = '23503';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      v_school_id::text || ':' || v_class_id::text || ':' || v_active_year_id::text || ':' || v_target_term_id::text,
      0
    )
  );

  update public.fee_structures as existing
  set status = 'Inactive',
      updated_at = pg_catalog.now()
  where existing.school_id = v_school_id
    and lower(btrim(existing.status)) = 'active'
    and existing.class_id = v_class_id
    and existing.academic_year_id = v_active_year_id
    and existing.term_id = v_target_term_id;

  get diagnostics v_replaced_structures = row_count;

  insert into public.fee_structures (
    school_id,
    class_id,
    academic_year_id,
    term_id,
    total_amount,
    currency_code,
    status
  )
  values (
    v_school_id,
    v_class_id,
    v_active_year_id,
    v_target_term_id,
    v_total_amount,
    v_currency_code,
    'Active'
  )
  returning id into v_new_structure_id;

  insert into public.fee_structure_items (
    school_id,
    fee_structure_id,
    fee_name,
    amount
  )
  select
    v_school_id,
    v_new_structure_id,
    item.fee_name,
    item.amount
  from public.fee_structure_items as item
  where item.fee_structure_id = p_fee_structure_id
    and item.school_id = v_school_id;

  get diagnostics v_copied_items = row_count;

  return query
  select v_new_structure_id, v_replaced_structures, v_copied_items;
end;
$$;

create or replace function public.copy_fee_structure_to_active_year(
  p_fee_structure_id uuid,
  p_target_term_id uuid default null
)
returns table (
  fee_structure_id uuid,
  replaced_structures integer,
  copied_items integer
)
language sql
security invoker
set search_path = ''
as $$
  select *
  from private.copy_fee_structure_to_active_year_internal(p_fee_structure_id, p_target_term_id);
$$;

revoke all on function private.copy_fee_structure_to_active_year_internal(uuid, uuid) from public, anon;
grant execute on function private.copy_fee_structure_to_active_year_internal(uuid, uuid) to authenticated;
revoke all on function public.copy_fee_structure_to_active_year(uuid, uuid) from public, anon;
grant execute on function public.copy_fee_structure_to_active_year(uuid, uuid) to authenticated;
