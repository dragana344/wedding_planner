-- 0206: the admin's access extension follows the event date.
--
-- couple_access_extended_until (0170) is an absolute date that the admin sets
-- and that is never before the event date (lib/admin/event-actions-core.ts
-- extendCoupleAccess). That rule was only checked when the extension was set:
-- moving the event later (venue full edit or admin edit) could leave the
-- extension before the new date. event_access_end / due_retention_event_ids
-- (0178) then ended the couple's access before the event and the retention
-- cron erased a future event's data.
--
-- Now, whenever the event date changes and the extension falls before the new
-- date, the extension is dropped and the normal end (event date + 6 months)
-- applies again. An extension on or after the new date is kept as it is.

create or replace function public.events_access_extension_follows_date()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  if new.couple_access_extended_until is not null
     and new.couple_access_extended_until < new.event_date then
    new.couple_access_extended_until := null;
  end if;
  return new;
end;
$$;
revoke all on function public.events_access_extension_follows_date() from public, anon, authenticated;

create trigger events_access_extension_follows_date
  before update of event_date on public.events
  for each row
  when (old.event_date is distinct from new.event_date)
  execute function public.events_access_extension_follows_date();
