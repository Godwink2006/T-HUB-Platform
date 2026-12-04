begin;

create table if not exists public.parent_contacts (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) > 0),
  phone text not null check (char_length(btrim(phone)) > 0),
  relationship text not null default 'Parent'
    check (relationship in ('Parent', 'Guardian', 'Other')),
  address text,
  notes text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists parent_contacts_school_id_idx
  on public.parent_contacts (school_id);

create index if not exists parent_contacts_student_id_idx
  on public.parent_contacts (student_id);

alter table public.parent_contacts enable row level security;

revoke all on table public.parent_contacts from public, anon;
grant select, insert, update, delete on table public.parent_contacts to authenticated;
grant all on table public.parent_contacts to service_role;

drop policy if exists "School admins and accountants can manage parent contacts"
  on public.parent_contacts;
create policy "School admins and accountants can manage parent contacts"
  on public.parent_contacts
  for all
  to authenticated
  using (
    exists (
      select 1
      from public.profiles as p
      where p.id = (select auth.uid())
        and p.school_id = parent_contacts.school_id
        and lower(p.role) in ('admin', 'accountant')
        and lower(coalesce(p.status, '')) = 'active'
    )
  )
  with check (
    exists (
      select 1
      from public.profiles as p
      where p.id = (select auth.uid())
        and p.school_id = parent_contacts.school_id
        and lower(p.role) in ('admin', 'accountant')
        and lower(coalesce(p.status, '')) = 'active'
    )
  );

commit;
