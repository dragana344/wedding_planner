-- 0216: the couple gets a heads-up 2-3 days before the guests' reminder goes
-- out (event_reminders, 0062) and may move it or switch it off; if they do
-- nothing it is sent by itself (the client's option C).
--
-- 1. event_reminders.confirmed_send_at: the couple's "leave it as it is" (or a
--    time saved inside the heads-up window) for exactly this send_at. It
--    stops counting by itself as soon as send_at differs (a date change moves
--    send_at, so the couple is told again).
-- 2. event_reminders.heads_up_emailed_for: the send_at the heads-up email was
--    already sent for (one email per send_at; a new time gets a new one).
--    Both are timestamps only: no personal data.
-- 3. events_move_reminder_with_date (0204) gains one branch: an event with no
--    reminder row whose default time has just passed (it moved, or was booked,
--    into the last 15 days) would be picked up by due_event_reminders at once.
--    It is held instead: a 'cancelled' row with the note 'too_close' that the
--    couple resolves by choosing a time (setReminder) or leaving it off.
-- 4. reminder_heads_up_due / claim_reminder_heads_up: which events need the
--    heads-up now, and the claim that lets exactly one caller email it.

begin;

alter table public.event_reminders
  add column confirmed_send_at timestamptz,
  add column heads_up_emailed_for timestamptz;

-- ---------------------------------------------------------------------------
-- 3. As 0204, plus the "no row, default already due" branch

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
  if r.status not in ('scheduled', 'cancelled') then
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

-- ---------------------------------------------------------------------------
-- 4. The heads-up

-- Events that need the heads-up at p_now: the reminder is scheduled (mirrors
-- due_event_reminders, 0062, without 'sending'), goes out within the next
-- three days, was not confirmed for this send_at and no heads-up was emailed
-- for it.
create or replace function public.reminder_heads_up_due(p_now timestamptz)
returns table(event_id uuid, send_at timestamptz)
language sql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
  select e.id, coalesce(r.send_at, default_reminder_at(e.event_date))
  from events e
  left join event_reminders r on r.event_id = e.id
  where e.status <> 'cancelled'
    and e.personal_data_erased_at is null
    and e.event_date >= (p_now at time zone 'Europe/Skopje')::date
    and coalesce(r.status, 'scheduled') = 'scheduled'
    and coalesce(r.send_at, default_reminder_at(e.event_date)) > p_now
    and coalesce(r.send_at, default_reminder_at(e.event_date)) - interval '3 days' <= p_now
    and (r.event_id is not null or default_reminder_at(e.event_date) >= e.created_at)
    and r.confirmed_send_at is distinct from coalesce(r.send_at, default_reminder_at(e.event_date))
    and r.heads_up_emailed_for is distinct from coalesce(r.send_at, default_reminder_at(e.event_date));
$$;
revoke all on function public.reminder_heads_up_due(timestamptz) from public, anon, authenticated;
grant execute on function public.reminder_heads_up_due(timestamptz) to service_role;

-- Marks the heads-up for p_send_at as emailed; true for exactly one caller.
-- With no row yet the default time applies, so the row is created with it
-- (p_send_at must be that default).
create or replace function public.claim_reminder_heads_up(p_event_id uuid, p_send_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_claimed boolean;
begin
  insert into event_reminders (event_id, send_at, status, heads_up_emailed_for)
  select e.id, default_reminder_at(e.event_date), 'scheduled', p_send_at
  from events e
  where e.id = p_event_id and default_reminder_at(e.event_date) = p_send_at
  on conflict (event_id) do nothing;
  if found then
    return true;
  end if;

  update event_reminders
    set heads_up_emailed_for = p_send_at
    where event_id = p_event_id
      and status = 'scheduled'
      and send_at = p_send_at
      and heads_up_emailed_for is distinct from p_send_at
    returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;
revoke all on function public.claim_reminder_heads_up(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_reminder_heads_up(uuid, timestamptz) to service_role;

commit;
