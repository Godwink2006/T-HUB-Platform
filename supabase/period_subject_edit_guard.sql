-- Prevent changes to period and subject details after they are in use.
-- Status remains editable so records can be deactivated or reactivated.

begin;

create schema if not exists private;

create or replace function private.guard_period_edit_after_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_is_used boolean;
begin
  perform 1
  from public.periods as period_row
  where period_row.id = old.id
  for update;

  select
    exists (
      select 1
      from public.attendance as attendance_row
      where attendance_row.period_id = old.id
    )
    or exists (
      select 1
      from public.timetable_lessons as lesson
      where lesson.period_id = old.id
    )
  into v_is_used;

  if v_is_used
     and (pg_catalog.to_jsonb(new) - 'status' - 'updated_at')
         is distinct from
         (pg_catalog.to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'This period is already used by attendance or timetable records. Only its status can be changed.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

create or replace function private.guard_subject_edit_after_use()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_is_used boolean;
begin
  perform 1
  from public.subjects as subject_row
  where subject_row.id = old.id
  for update;

  select
    exists (
      select 1
      from public.attendance as attendance_row
      where attendance_row.subject_id = old.id
    )
    or exists (
      select 1
      from public.grades as grade
      where grade.subject_id = old.id
    )
    or exists (
      select 1
      from public.timetable_lessons as lesson
      where lesson.subject_id = old.id
    )
    or exists (
      select 1
      from public.teacher_assignments as assignment
      where assignment.subject_id = old.id
    )
  into v_is_used;

  if v_is_used
     and (pg_catalog.to_jsonb(new) - 'status' - 'updated_at')
         is distinct from
         (pg_catalog.to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'This subject is already used by grade, attendance, timetable, or teacher assignment records. Only its status can be changed.'
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function private.guard_period_edit_after_use() from public, anon, authenticated;
revoke all on function private.guard_subject_edit_after_use() from public, anon, authenticated;

drop trigger if exists periods_guard_edit_after_use on public.periods;
create trigger periods_guard_edit_after_use
before update on public.periods
for each row execute function private.guard_period_edit_after_use();

drop trigger if exists subjects_guard_edit_after_use on public.subjects;
create trigger subjects_guard_edit_after_use
before update on public.subjects
for each row execute function private.guard_subject_edit_after_use();

commit;
