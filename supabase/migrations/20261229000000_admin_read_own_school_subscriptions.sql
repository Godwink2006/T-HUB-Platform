-- Allow active school administrators to view (SELECT only) subscription rows
-- for their own school, while keeping super-admin full control and active-user guards.

drop policy if exists "School admins can view their own school subscriptions"
  on public.subscriptions;

create policy "School admins can view their own school subscriptions"
  on public.subscriptions
  as permissive
  for select
  to authenticated
  using (
    school_id = public.get_user_school_id()
    and public.is_admin()
    and public.is_active_user()
  );
