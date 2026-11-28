-- Group C, task C3: past events stay workable for the venue, "Завршен" is
-- set automatically, and the reports count the venue's own money honestly.
--
-- 1. events.amount_paid ("Платено вкупно"): everything the venue has
--    received for the event so far, the deposit included. Null means only
--    the deposit was recorded, so what the venue holds is
--    coalesce(amount_paid, deposit_paid, 0). Manual record-keeping like
--    total_price/deposit_paid (0021): private (not in 0117's staff column
--    grant), read and written with the service role behind manager
--    elevation. Kept on erasure.
-- 2. complete_ended_events(): the daily cron marks every event that has
--    ended (event_span's end, 0186; Skopje time) as 'completed', skipping
--    cancelled ones, one 'event_completed' audit row per event (system).
-- 3. events_sync_mini_reservation (0174 body): a mini event's reservation
--    also follows the event into 'completed' and back out of it.
-- 4. deleted_event_records: what is left of a hard-deleted event for the
--    venue's reports — date, type, halls, status, money and the final guest
--    number. No names, contacts or notes (and not "Друго"'s own label,
--    which can name someone). Written by a BEFORE DELETE trigger, only for
--    a single event's delete (not when the whole venue account goes; the
--    rows cascade with the venue).
-- 5. event_final_guests() / venue_report_events(): the report's rows. The
--    final guest number is the latest sent menu numbers' headcount (the
--    estimated part kept apart), else the confirmed guests' party sizes,
--    else the venue's estimate — with which one it was.

begin;

-- 1. Paid so far -------------------------------------------------------------

alter table public.events
  add column amount_paid numeric null
    constraint events_amount_paid_range check (amount_paid is null or (amount_paid >= 0 and amount_paid < 1e12));

-- 2. Automatic "Завршен" ------------------------------------------------------

-- p_now is the Skopje wall clock; left out, it is now. p_venue_id limits it
-- to one venue (left out: every venue, as the cron runs it). Returns how
-- many events were completed. Ends are compared as event_span (0186) computes
-- them: an end at or before the start is the next day, no end time is the
-- end of that day.
create or replace function public.complete_ended_events(p_now timestamp default null, p_venue_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamp := coalesce(p_now, now() at time zone 'Europe/Skopje');
  v_count int;
begin
  with due as (
    select id, status as previous_status
    from events
    where status not in ('completed', 'cancelled')
      and (p_venue_id is null or venue_id = p_venue_id)
      and upper(event_span(event_date, start_time, end_time)) <= v_now
    for update skip locked
  ),
  done as (
    update events e set status = 'completed'
    from due
    where e.id = due.id
    returning e.id, e.venue_id, e.event_date, e.event_type, due.previous_status
  )
  insert into audit_log (actor_type, actor_id, action, venue_id, event_id, target_id, details)
  select 'system', null, 'event_completed', venue_id, id, id,
    jsonb_build_object('event_date', event_date, 'event_type', event_type, 'previous_status', previous_status)
  from done;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.complete_ended_events(timestamp, uuid) from public, anon, authenticated;
grant execute on function public.complete_ended_events(timestamp, uuid) to service_role;

-- 3. A mini event's reservation follows it into 'completed' (0174 body) -----

create or replace function public.events_sync_mini_reservation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not venue_has_feature(new.venue_id, 'reservations') then
    return new;
  end if;
  if new.status = 'cancelled' then
    update reservations set status = 'cancelled'
    where event_id = new.id and status in ('reserved', 'seated');
  -- added (0187): finished with its event.
  elsif new.status = 'completed' then
    update reservations set status = 'completed'
    where event_id = new.id and status in ('reserved', 'seated');
  elsif old.status in ('cancelled', 'completed') then
    -- changed (0187): reopening a completed event books its tables again too.
    begin
      update reservations set status = 'reserved' where event_id = new.id and status = old.status;
    exception when exclusion_violation then
      delete from reservation_tables
      where reservation_id in (select id from reservations where event_id = new.id and status = old.status);
      update reservations set status = 'reserved' where event_id = new.id and status = old.status;
    end;
  end if;
  return new;
end;
$$;
revoke all on function public.events_sync_mini_reservation() from public, anon, authenticated;

-- 5a. The final guest number (before 4, which uses it) ----------------------

-- p_estimate is the event's own guest_count_estimate. 'numbers' counts the
-- people at the tables per the latest sending (meals, its estimated part,
-- and the children eating no meal); `estimated` is that estimated part.
-- 'confirmed' is the confirmed guests' party sizes (none confirmed → next).
create or replace function public.event_final_guests(p_event_id uuid, p_estimate int)
returns table (guests int, source text, estimated int)
language sql
stable
set search_path = public, pg_temp
as $$
  select
    coalesce(s.n, c.n, p_estimate),
    case when s.n is not null then 'numbers' when c.n is not null then 'confirmed' when p_estimate is not null then 'estimate' end,
    coalesce(s.est, 0)
  from (select 1) one
  left join lateral (
    select sub.total + sub.estimated_total + coalesce(sub.no_meal_count, 0) as n, sub.estimated_total as est
    from event_menu_submissions sub
    where sub.event_id = p_event_id
    order by sub.sent_at desc, sub.id desc
    limit 1
  ) s on true
  left join lateral (
    select nullif(sum(g.party_size), 0)::int as n
    from event_guests g
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed'
  ) c on true
$$;
revoke all on function public.event_final_guests(uuid, int) from public, anon, authenticated;
grant execute on function public.event_final_guests(uuid, int) to service_role;

-- 4. Deleted events stay in the reports --------------------------------------

create table public.deleted_event_records (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  event_id uuid not null,
  event_date date not null,
  event_type text not null,
  seating_mode text null,
  status text not null,
  room_ids uuid[] not null default '{}',
  total_price numeric null,
  deposit_paid numeric null,
  amount_paid numeric null,
  guests int null,
  guests_source text null check (guests_source is null or guests_source in ('numbers', 'confirmed', 'estimate')),
  guests_estimated int not null default 0,
  deleted_at timestamptz not null default now()
);
create index deleted_event_records_venue_date on public.deleted_event_records (venue_id, event_date);
alter table public.deleted_event_records enable row level security;
revoke all on public.deleted_event_records from anon, authenticated;
grant all on public.deleted_event_records to service_role;

create or replace function public.events_keep_deleted_record()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guests record;
begin
  -- A venue account deletion cascades its events after the venue row is
  -- gone: a full deletion, nothing to keep.
  if not exists (select 1 from venues where id = old.venue_id) then
    return old;
  end if;
  select * into v_guests from event_final_guests(old.id, old.guest_count_estimate);
  insert into deleted_event_records (
    venue_id, event_id, event_date, event_type, seating_mode, status, room_ids,
    total_price, deposit_paid, amount_paid, guests, guests_source, guests_estimated
  )
  values (
    old.venue_id, old.id, old.event_date, old.event_type, old.seating_mode, old.status,
    coalesce((select array_agg(er.room_id order by er.room_id) from event_rooms er where er.event_id = old.id), '{}'),
    old.total_price, old.deposit_paid, old.amount_paid, v_guests.guests, v_guests.source, coalesce(v_guests.estimated, 0)
  );
  return old;
end;
$$;
revoke all on function public.events_keep_deleted_record() from public, anon, authenticated;

create trigger events_keep_deleted_record
  before delete on public.events
  for each row execute function public.events_keep_deleted_record();

-- 5b. The report's rows ------------------------------------------------------

-- Every event of the venue in the period (by event date, both ends
-- inclusive, null = open), live and deleted, with the venue's own money and
-- the final guest number. Called by the reports route with the service
-- role after the manager check; ordered by date and id so pages line up.
create or replace function public.venue_report_events(p_venue_id uuid, p_from date default null, p_to date default null)
returns table (
  id uuid,
  event_date date,
  event_type text,
  status text,
  room_ids uuid[],
  total_price numeric,
  paid numeric,
  guests int,
  guests_source text,
  guests_estimated int,
  deleted boolean
)
language sql
stable
set search_path = public, pg_temp
as $$
  select * from (
    select
      e.id, e.event_date, e.event_type, e.status,
      coalesce((select array_agg(er.room_id order by er.room_id) from event_rooms er where er.event_id = e.id), '{}'::uuid[]),
      e.total_price, coalesce(e.amount_paid, e.deposit_paid, 0),
      g.guests, g.source, g.estimated, false
    from events e
    cross join lateral event_final_guests(e.id, e.guest_count_estimate) g
    where e.venue_id = p_venue_id
      and (p_from is null or e.event_date >= p_from)
      and (p_to is null or e.event_date <= p_to)
    union all
    select
      d.event_id, d.event_date, d.event_type, d.status, d.room_ids,
      d.total_price, coalesce(d.amount_paid, d.deposit_paid, 0),
      d.guests, d.guests_source, d.guests_estimated, true
    from deleted_event_records d
    where d.venue_id = p_venue_id
      and (p_from is null or d.event_date >= p_from)
      and (p_to is null or d.event_date <= p_to)
  ) r
  order by r.event_date, r.id
$$;
revoke all on function public.venue_report_events(uuid, date, date) from public, anon, authenticated;
grant execute on function public.venue_report_events(uuid, date, date) to service_role;

commit;
