-- Preserve the current admin and super-admin rules while allowing active
-- accountants to create fee structures and their item rows in their school.
-- Structure UPDATE and DELETE policies remain unchanged.

drop policy if exists fee_structures_insert_authenticated
  on public.fee_structures;

create policy fee_structures_insert_authenticated
  on public.fee_structures
  as permissive
  for insert
  to authenticated
  with check (
    (select is_super_admin())
    or (
      school_id = get_user_school_id()
      and (is_admin() or is_accountant())
      and is_active_user()
    )
  );

drop policy if exists fee_structure_items_insert_authenticated
  on public.fee_structure_items;

create policy fee_structure_items_insert_authenticated
  on public.fee_structure_items
  as permissive
  for insert
  to authenticated
  with check (
    (select is_super_admin())
    or (
      school_id = get_user_school_id()
      and (is_admin() or is_accountant())
      and is_active_user()
    )
  );

-- The edit RPC replaces a structure's item rows by deleting them and then
-- inserting the submitted list. Keep that delete scoped to active accountants
-- in their own school; the existing admin/super-admin delete policy remains.
drop policy if exists fee_structure_items_delete_accountant
  on public.fee_structure_items;

create policy fee_structure_items_delete_accountant
  on public.fee_structure_items
  as permissive
  for delete
  to authenticated
  using (
    school_id = get_user_school_id()
    and is_accountant()
    and is_active_user()
  );
