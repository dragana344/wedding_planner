-- 0204 (group D, fixes from the final review).
--
-- 1. A guest's updated_at (0202) moves with their menu split only when the
--    split really changed. Until now every write to event_guest_menu_counts
--    moved it — also an answer saved again with the same menus (the split is
--    rewritten: deleted and put back), which made someone's open form "stale"
--    for nothing.
-- 2. apply_couple_rsvp_answer: the couple's "Внеси одговор" checks the guest's
--    version inside the same transaction that writes the answer. The guest's
--    own answer through the invitation keeps calling apply_rsvp_answer (0184)
--    directly and is never refused.
-- 3. A budget line holds at most 50 payments (0201).
-- 4. 0203: when the event's date moves so close that even the default
--    reminder time has passed, the reminder is switched off instead of being
--    left "scheduled" in the past (the next cron run would have sent it at
--    once). The couple reads why and can remind the guests by hand.
--
-- No new columns or tables: nothing new to erase or export.

begin;

-- ---------------------------------------------------------------------------
-- 1. The menu split moves the guest's stamp only when it changed

-- A guest's split as one comparable text ("<menu>:<count>,…", '' for none).
create function public.guest_menu_split(p_guest_id uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(string_agg(menu_template_id::text || ':' || count, ',' order by menu_template_id), '')
  from event_guest_menu_counts
  where guest_id = p_guest_id;
$$;

revoke all on function public.guest_menu_split(uuid) from public, anon, authenticated;

-- Before the first change to a guest's split in a transaction: remember the
-- split as it was (two transaction-local settings: whose, and what). One
-- guest at a time is remembered — every writer changes one guest's split per
-- transaction. When a transaction moves on to another guest (a menu taken
-- off the event deletes many guests' rows), the one before is counted as
-- changed right away: never a change that goes unstamped.
-- Security definer, like 0123: staff deleting a menu reach these rows through
-- a cascade and hold no rights on the guests' tables themselves.
create function public.remember_guest_menu_split()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest uuid := case tg_op when 'INSERT' then new.guest_id else old.guest_id end;
  v_tracked text := nullif(current_setting('app.menu_split_guest', true), '');
begin
  if v_tracked is distinct from v_guest::text then
    if v_tracked is not null then
      update event_guests set updated_at = clock_timestamp() where id = v_tracked::uuid;
    end if;
    perform set_config('app.menu_split_guest', v_guest::text, true);
    perform set_config('app.menu_split_before', guest_menu_split(v_guest), true);
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.remember_guest_menu_split() from public, anon, authenticated;

create trigger event_guest_menu_counts_remember_split
  before insert or update or delete on public.event_guest_menu_counts
  for each row execute function public.remember_guest_menu_split();

-- At the end of the transaction (the trigger below is deferred): the guest's
-- stamp moves when the split is not what it was at the start. A split
-- deleted and written back the same leaves it alone. When the guest is being
-- deleted (the counts cascade) there is no row left to touch.
create or replace function public.touch_guest_on_menu_counts()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest uuid := coalesce(new.guest_id, old.guest_id);
  v_now text;
begin
  -- A row moved to another guest (nothing does this): both changed.
  if tg_op = 'UPDATE' and new.guest_id is distinct from old.guest_id then
    update event_guests set updated_at = clock_timestamp() where id in (old.guest_id, new.guest_id);
    return null;
  end if;
  -- Not the remembered guest: already stamped when the transaction moved on.
  if nullif(current_setting('app.menu_split_guest', true), '') is distinct from v_guest::text then
    return null;
  end if;
  v_now := guest_menu_split(v_guest);
  if v_now is distinct from current_setting('app.menu_split_before', true) then
    update event_guests set updated_at = clock_timestamp() where id = v_guest;
    -- Once per transaction: the rows after this one find the split as remembered.
    perform set_config('app.menu_split_before', v_now, true);
  end if;
  return null;
end;
$$;

drop trigger event_guest_menu_counts_touch_guest on public.event_guest_menu_counts;
create constraint trigger event_guest_menu_counts_touch_guest
  after insert or update or delete on public.event_guest_menu_counts
  deferrable initially deferred
  for each row execute function public.touch_guest_on_menu_counts();

-- ---------------------------------------------------------------------------
-- 2. "Внеси одговор": the version check and the answer in one transaction

-- RA003: the guest changed after the couple's form loaded them
-- (p_expected_updated_at). The row lock is held until the answer is written,
-- so nobody's change can land in between. A guest that is not this event's is
-- left to apply_rsvp_answer (RA002).
create function public.apply_couple_rsvp_answer(
  p_event_id uuid,
  p_guest_id uuid,
  p_answer jsonb,
  p_record jsonb,
  p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_updated_at timestamptz;
begin
  select updated_at into v_updated_at from event_guests where id = p_guest_id and event_id = p_event_id for update;
  if found and p_expected_updated_at is not null and v_updated_at is distinct from p_expected_updated_at then
    raise exception 'guest changed since the form loaded' using errcode = 'RA003';
  end if;
  return apply_rsvp_answer(p_event_id, p_guest_id, null, p_answer, false, null, false, p_record);
end;
$$;

revoke all on function public.apply_couple_rsvp_answer(uuid, uuid, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.apply_couple_rsvp_answer(uuid, uuid, jsonb, jsonb, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 3. At most 50 payments on a budget line

-- BP050. The line is locked first, like the recount (0201), so two payments
-- added at the same moment are both counted.
create function public.budget_payments_cap()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform 1 from event_budget_items where id = new.item_id for no key update;
  if (select count(*) from event_budget_payments where item_id = new.item_id) >= 50 then
    raise exception 'a budget line holds at most 50 payments' using errcode = 'BP050';
  end if;
  return new;
end;
$$;

revoke all on function public.budget_payments_cap() from public, anon, authenticated;

create trigger event_budget_payments_cap
  before insert on public.event_budget_payments
  for each row execute function public.budget_payments_cap();

-- ---------------------------------------------------------------------------
-- 4. A reminder that can no longer be sent on time is not sent by itself

alter table public.event_reminders drop constraint event_reminders_date_change_note_check;
alter table public.event_reminders
  add constraint event_reminders_date_change_note_check check (date_change_note in ('moved', 'reset', 'too_close'));

-- As 0203, plus the last branch: the moved time has passed and so has the
-- default (the event is now less than 15 days away) — the reminder is
-- switched off with the note 'too_close'. If the date later moves far enough
-- away again, a reminder switched off this way (not by the couple) comes back
-- on the default time.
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
  -- No row: the default time applies and follows the date by itself.
  if not found or r.status not in ('scheduled', 'cancelled') then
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
