-- Preserve the session teacher separately from the person who records attendance.
-- Existing rows remain null so their original author is not guessed.
alter table public.attendance
  add column if not exists created_by uuid references auth.users(id) on delete set null;

alter table public.attendance
  alter column created_by set default auth.uid();
