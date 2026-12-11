-- 0223: reminder delivery per guest, a new reminder when the details change,
-- and the narrow races of the couple's reminder actions closed in SQL.
--
-- 1. event_guests.reminder_failed_at: when the last send to the guest failed
--    (cleared on success). event_guests.reminder_sent_for: a fingerprint of the
--    reminder's content that was sent to the guest (lib/couple/reminder-fingerprint.ts).
--    A guest whose fingerprint differs from the current one has an out-of-date
--    reminder. Guests sent before this migration have it null: never out of date.
-- 2. reminder_save / reminder_send_now / reminder_confirm: one guarded statement
--    (or one transaction) each, so two clicks or a click racing the cron can
--    never put a 'sending'/'sent' reminder back to 'scheduled' or clear the
--    guests' stamps twice.

begin;

alter table public.event_guests
  add column reminder_failed_at timestamptz,
  add column reminder_sent_for text;

-- The couple moves the reminder, or switches it off (p_enabled = false).
-- Only a missing row or a 'scheduled'/'cancelled' one is changed; false when
-- the reminder is already sending or sent. Switching on a reminder that had
-- already gone out clears the guests' stamps so everyone is reminded again.
create or replace function public.reminder_save(
  p_event_id uuid,
  p_send_at timestamptz,
  p_enabled boolean,
  p_confirmed_send_at timestamptz,
  p_now timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  r event_reminders%rowtype;
  v_status text := case when p_enabled then 'scheduled' else 'cancelled' end;
  v_confirmed timestamptz := case when p_enabled then p_confirmed_send_at end;
begin
  insert into event_reminders (event_id, send_at, status, date_change_note, confirmed_send_at, updated_at)
  values (p_event_id, p_send_at, v_status, null, v_confirmed, p_now)
  on conflict (event_id) do nothing;
  if found then
    return true;
  end if;

  select * into r from event_reminders where event_id = p_event_id for update;
  if not found or r.status not in ('scheduled', 'cancelled') then
    return false;
  end if;

  if p_enabled and r.sent_at is not null and r.sent_count > 0 then
    update event_guests
      set reminder_sent_at = null, reminder_sent_for = null
      where event_id = p_event_id and reminder_sent_at is not null;
  end if;
  update event_reminders
    set send_at = p_send_at,
        status = v_status,
        date_change_note = null,
        confirmed_send_at = v_confirmed,
        updated_at = p_now
    where event_id = p_event_id;
  return true;
end;
$$;
revoke all on function public.reminder_save(uuid, timestamptz, boolean, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.reminder_save(uuid, timestamptz, boolean, timestamptz, timestamptz) to service_role;

-- "Прати сега": the held reminder (too_close / moved_after_sent) goes out on
-- the next cron run. With p_fingerprint, a 'sent' reminder whose guests have
-- an out-of-date one (details changed, guest.reminder_sent_for differs) is
-- scheduled too; their stamps are kept (the fingerprint picks them). One
-- guarded UPDATE decides, so of two concurrent calls exactly one returns true.
create or replace function public.reminder_send_now(p_event_id uuid, p_now timestamptz, p_fingerprint text default null)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_was_sent boolean;
begin
  update event_reminders
    set status = 'scheduled',
        send_at = p_now,
        date_change_note = null,
        confirmed_send_at = null,
        heads_up_emailed_for = null,
        updated_at = p_now
    where event_id = p_event_id
      and status = 'cancelled'
      and date_change_note in ('too_close', 'moved_after_sent')
    returning (sent_at is not null and sent_count > 0) into v_was_sent;
  if found then
    -- Held after an earlier send: everyone who said yes/maybe is reminded again.
    if v_was_sent then
      update event_guests
        set reminder_sent_at = null, reminder_sent_for = null
        where event_id = p_event_id and reminder_sent_at is not null;
    end if;
    return true;
  end if;

  if p_fingerprint is null then
    return false;
  end if;
  update event_reminders r
    set status = 'scheduled',
        send_at = p_now,
        date_change_note = null,
        confirmed_send_at = null,
        heads_up_emailed_for = null,
        updated_at = p_now
    where r.event_id = p_event_id
      and r.status = 'sent'
      and r.sent_count > 0
      and exists (
        select 1 from event_guests g
        where g.event_id = r.event_id
          and g.rsvp_status in ('confirmed', 'later')
          and g.email is not null
          and g.reminder_sent_for is not null
          and g.reminder_sent_for <> p_fingerprint
      );
  return found;
end;
$$;
revoke all on function public.reminder_send_now(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.reminder_send_now(uuid, timestamptz, text) to service_role;

-- "Остави како што е": inside the three-day window the current time is
-- confirmed. A missing row is created at the default time (as the cron does).
-- False when nothing was confirmed (outside the window, switched off, sending, sent).
create or replace function public.reminder_confirm(p_event_id uuid, p_now timestamptz)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  insert into event_reminders (event_id, send_at, status, confirmed_send_at, updated_at)
  select e.id, default_reminder_at(e.event_date), 'scheduled', default_reminder_at(e.event_date), p_now
  from events e
  where e.id = p_event_id
    and p_now < default_reminder_at(e.event_date)
    and p_now >= default_reminder_at(e.event_date) - interval '3 days'
  on conflict (event_id) do nothing;
  if found then
    return true;
  end if;

  update event_reminders
    set confirmed_send_at = send_at, updated_at = p_now
    where event_id = p_event_id
      and status = 'scheduled'
      and p_now < send_at
      and p_now >= send_at - interval '3 days';
  return found;
end;
$$;
revoke all on function public.reminder_confirm(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.reminder_confirm(uuid, timestamptz) to service_role;

-- Sending bookkeeping is not a change of the guest (0202): the new columns
-- must not move the guest's version stamp either.
drop trigger event_guests_touch_updated_at on public.event_guests;
create trigger event_guests_touch_updated_at
  before update on public.event_guests
  for each row execute function public.touch_updated_at('invitation_sent_at', 'invitation_channel', 'reminder_sent_at', 'reminder_failed_at', 'reminder_sent_for');

commit;
