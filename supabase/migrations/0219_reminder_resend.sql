-- 0219: a second reminder when the event's date moves after the guests'
-- reminder was already sent (the client's decision).
--
-- events_move_reminder_with_date (0216) left a 'sent' reminder alone, so the
-- guests kept the old date. Now, when the reminder was really sent
-- (sent_count > 0) and the event is still ahead, the row is put on hold:
-- status 'cancelled' with the note 'moved_after_sent', send_at = the new
-- default time. Nothing goes out by itself: the couple decides (send now,
-- choose a time, or leave it). sent_at and sent_count stay as they were.
-- A later date move leaves that hold as it is. 'sending', and 'sent' with
-- nobody emailed (sent_count = 0), are left alone as before.

begin;

alter table public.event_reminders drop constraint event_reminders_date_change_note_check;
alter table public.event_reminders
  add constraint event_reminders_date_change_note_check check (date_change_note in ('moved', 'reset', 'too_close', 'moved_after_sent'));

create or replace function public.events_move_reminder_with_date()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  r event_reminders%rowtype;
  v_moved timestamptz;
  v_default timestamptz := default_reminder_at(new.event_date);
  v_auto_off boolean;
begin
  select * into r from event_reminders where event_id = new.id for update;
  if not found then
    -- No row: the default time applies and follows the date by itself — unless
    -- it has already passed (and was still ahead when the event was booked),
    -- in which case due_event_reminders would send it at once. Held instead.
    if v_default <= now()
       and v_default >= new.created_at
       and new.status <> 'cancelled'
       and new.personal_data_erased_at is null then
      insert into event_reminders (event_id, send_at, status, date_change_note, updated_at)
      values (new.id, v_default, 'cancelled', 'too_close', now())
      on conflict (event_id) do nothing;
    end if;
    return null;
  end if;

  -- Already sent to guests: they have the old date, so a new reminder is
  -- offered to the couple (never sent by itself).
  if r.status = 'sent' and r.sent_count > 0 then
    if new.event_date >= (now() at time zone 'Europe/Skopje')::date
       and new.status <> 'cancelled'
       and new.personal_data_erased_at is null then
      update event_reminders
        set status = 'cancelled',
            date_change_note = 'moved_after_sent',
            send_at = v_default,
            confirmed_send_at = null,
            heads_up_emailed_for = null,
            updated_at = now()
        where event_id = new.id;
    end if;
    return null;
  end if;
  if r.status not in ('scheduled', 'cancelled') then
    return null;
  end if;
  -- The couple has not decided about the second reminder yet: the note stays.
  if r.status = 'cancelled' and r.date_change_note is not distinct from 'moved_after_sent' then
    return null;
  end if;
  v_auto_off := r.status = 'cancelled' and r.date_change_note is not distinct from 'too_close';

  -- Whole days on the Skopje clock, so 16:30 stays 16:30 across a clock change.
  v_moved := ((r.send_at at time zone 'Europe/Skopje') + make_interval(days => new.event_date - old.event_date))
             at time zone 'Europe/Skopje';
  if v_moved > now() and not v_auto_off then
    -- A reminder already back on the default stays marked as such.
    update event_reminders
      set send_at = v_moved,
          date_change_note = case when r.status = 'scheduled' then coalesce(nullif(r.date_change_note, 'moved'), 'moved') end,
          updated_at = now()
      where event_id = new.id;
  elsif v_default > now() then
    update event_reminders
      set send_at = v_default,
          status = case when v_auto_off then 'scheduled' else r.status end,
          date_change_note = case when r.status = 'scheduled' or v_auto_off then 'reset' end,
          updated_at = now()
      where event_id = new.id;
  else
    update event_reminders
      set send_at = v_default,
          status = 'cancelled',
          date_change_note = case when r.status = 'scheduled' or v_auto_off then 'too_close' end,
          updated_at = now()
      where event_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function public.events_move_reminder_with_date() from public, anon, authenticated;

commit;
