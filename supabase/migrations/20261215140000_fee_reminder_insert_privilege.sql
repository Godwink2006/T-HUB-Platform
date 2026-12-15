-- Fee reminders are inserted by the authenticated send-fee-reminder Edge
-- Function through its service-role client. The selected id is returned to the
-- caller, so the service role also needs SELECT on this table.
GRANT INSERT, SELECT ON TABLE public.announcements TO service_role;
