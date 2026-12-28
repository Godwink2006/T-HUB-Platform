begin;

create table public.front_desk_visits (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id),
  visitor_name text not null check (char_length(btrim(visitor_name)) between 1 and 150),
  visitor_phone text check (char_length(visitor_phone) <= 40),
  visit_purpose text not null check (char_length(btrim(visit_purpose)) between 1 and 500),
  host_profile_id uuid references public.profiles(id),
  department text check (char_length(department) <= 150),
  student_id uuid references public.students(id),
  checked_in_at timestamptz not null default now(),
  checked_out_at timestamptz,
  status text not null default 'checked_in' check (status in ('checked_in', 'checked_out')),
  notes text check (char_length(notes) <= 2000),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  check ((status = 'checked_in' and checked_out_at is null) or
         (status = 'checked_out' and checked_out_at is not null and checked_out_at >= checked_in_at))
);

create index front_desk_visits_school_time_idx on public.front_desk_visits(school_id, checked_in_at desc);
create index front_desk_visits_host_idx on public.front_desk_visits(host_profile_id);
create index front_desk_visits_student_idx on public.front_desk_visits(student_id);
create index front_desk_visits_creator_idx on public.front_desk_visits(created_by);

alter table public.front_desk_visits enable row level security;
revoke all on public.front_desk_visits from anon, authenticated;
grant select, insert on public.front_desk_visits to authenticated;
grant update (checked_out_at, status) on public.front_desk_visits to authenticated;

create policy front_desk_read on public.front_desk_visits for select to authenticated
using (
  public.is_school_active(school_id) and exists (
    select 1 from public.profiles p where p.id = (select auth.uid())
    and p.school_id = front_desk_visits.school_id
    and lower(p.status) = 'active' and lower(p.role) in ('admin', 'receptionist')
  )
);
create policy front_desk_insert on public.front_desk_visits for insert to authenticated
with check (
  created_by = (select auth.uid()) and status = 'checked_in' and checked_out_at is null
  and public.is_school_active(school_id) and exists (
    select 1 from public.profiles p where p.id = (select auth.uid())
    and p.school_id = front_desk_visits.school_id
    and lower(p.status) = 'active' and lower(p.role) in ('admin', 'receptionist')
  )
  and (host_profile_id is null or exists (
    select 1 from public.profiles h where h.id = host_profile_id and h.school_id = front_desk_visits.school_id
  ))
  and (student_id is null or exists (
    select 1 from public.students s where s.id = student_id and s.school_id = front_desk_visits.school_id
  ))
);
create policy front_desk_checkout on public.front_desk_visits for update to authenticated
using (
  status = 'checked_in' and public.is_school_active(school_id) and exists (
    select 1 from public.profiles p where p.id = (select auth.uid())
    and p.school_id = front_desk_visits.school_id
    and lower(p.status) = 'active' and lower(p.role) in ('admin', 'receptionist')
  )
)
with check (
  status = 'checked_out' and checked_out_at is not null and public.is_school_active(school_id)
  and exists (
    select 1 from public.profiles p where p.id = (select auth.uid())
    and p.school_id = front_desk_visits.school_id
    and lower(p.status) = 'active' and lower(p.role) in ('admin', 'receptionist')
  )
);
commit;
