-- Cover foreign keys reported by the live database catalog.
-- Student report card indexes are in 20261226190500.
create index if not exists attendance_created_by_idx
  on public.attendance (created_by);

create index if not exists announcements_target_parent_user_id_idx
  on public.announcements (target_parent_user_id);
