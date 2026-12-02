-- 0205: an event whose personal data is erased cannot be reopened.
--
-- A cancelled event is erased by the retention cron the day after its couple
-- access ends (0170, at most 30 days after the cancellation). Until now its
-- status could still be set back to preparation/confirmed/in_progress — by
-- the venue's full edit (update_event_full), the status-only route, or the
-- admin edit — which left a live event with no guests, no couple login and
-- an access phase stuck at "closed".
--
-- This trigger refuses that change wherever it comes from. Moving between
-- the two inactive statuses (cancelled, completed) stays allowed. The message
-- is the literal of EVENT_DATA_ERASED_MESSAGE (lib/couple/access.ts), which
-- lib/api/handler.ts isUserFacingError passes through to the venue/admin.

create or replace function public.events_no_reopen_after_erasure()
returns trigger
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  if old.personal_data_erased_at is not null
     and new.status not in ('cancelled', 'completed') then
    raise exception using
      errcode = 'P0001',
      message = 'Податоците на овој настан се веќе избришани, па не може повторно да се отвори. Направете нов настан.';
  end if;
  return new;
end;
$$;
revoke all on function public.events_no_reopen_after_erasure() from public, anon, authenticated;

create trigger events_no_reopen_after_erasure
  before update of status on public.events
  for each row
  when (old.status is distinct from new.status)
  execute function public.events_no_reopen_after_erasure();
