-- 0241: the managers' names in the audit log are for the managers only.
--
-- Staff share one login, and its table grant (0042) covered every column, so
-- the names hidden on Известувања could still be read with that login's own
-- session. The panel now reads the log on the server (lib/venue/notifications.ts).
-- The row policy (own venue, no guest answers) is unchanged.
--
-- Applied after the deploy that stops reading these columns with the staff
-- session; the version before it needs them.

begin;

revoke select on public.audit_log from authenticated;
grant select (id, occurred_at, actor_type, action, venue_id, event_id, target_id, request_id, details, staff_name)
  on public.audit_log to authenticated;

revoke execute on function public.venue_audit_people(uuid) from authenticated;

commit;
