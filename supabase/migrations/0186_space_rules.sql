-- 0186 (group C, task C2): one space rule, enforced by the database. When
-- there is no space the write is refused; there is no "save anyway".
--
--   * A full event (seating_mode 'full') takes the WHOLE hall for its span:
--     no other full event, mini event or table reservation may overlap it in
--     any of its halls.
--   * A mini event and a table reservation claim only their tables: they
--     may share a hall when the tables are free, but never with a full
--     event. The same table can't be booked twice at overlapping times
--     (0035's exclusion constraint, unchanged; this adds a readable message).
--   * Cancelled and completed events/reservations never block.
--
-- Spans (local venue time, timestamp without tz):
--   * event_span (new): event_date + start_time .. end_time; an end at or
--     before the start runs into the next day (0015); no end time means
--     "until the end of that day" (venues have no default length setting);
--     no start time means "from the start of the day".
--   * reservation_span (0035, unchanged): a missing end is a 3-hour block.
--     A mini event's table claim is its reservation, so its tables use this
--     span, while the mini event itself (against full events) uses
--     event_span.
--
-- Only date/time/room/table/status changes are checked, so existing
-- overlapping rows stay editable for every other field (the WHEN clauses
-- below). Errors are SQLSTATE 23P01 with hint 'space_conflict' and a
-- Macedonian message that names what is in the way (hall, time, event type
-- or "резервација на маси", table numbers), never a client's name.
--
-- Races: every check first takes a transaction-level advisory lock per hall,
-- so two bookings of the same hall are checked one after the other and the
-- second one sees the first.

begin;

-- 1. Spans and message pieces -------------------------------------------------

create or replace function public.event_span(p_date date, p_start time, p_end time)
returns tsrange
language sql
immutable
set search_path = pg_catalog
as $$
  select tsrange(
    p_date + coalesce(p_start, time '00:00'),
    case
      when p_end is null then (p_date + 1)::timestamp
      when p_end <= coalesce(p_start, time '00:00') then (p_date + 1) + p_end
      else p_date + p_end
    end,
    '[)'
  )
$$;

-- An event type as it reads inside the message: "(свадба)". An "Друго"
-- event uses the venue's own type name (0148), never the couple's names.
create or replace function public.space_type_label(p_type text, p_label text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case p_type
    when 'wedding' then 'свадба'
    when 'birthday' then 'роденден'
    when 'baptism' then 'крштевање'
    when 'graduation' then 'матурска вечер'
    when 'anniversary' then 'годишнина'
    when 'family' then 'семејна прослава'
    when 'corporate' then 'корпоративен настан'
    when 'conference' then 'конференција'
    when 'presentation' then 'презентација'
    when 'seminar' then 'семинар'
    when 'team_building' then 'team building'
    when 'new_year' then 'новогодишна прослава'
    when 'school' then 'училишна прослава'
    when 'baby_shower' then 'baby shower'
    else coalesce(nullif(btrim(p_label), ''), 'настан')
  end
$$;

-- "од 18:00 до 02:00", "цел ден", with the date in front when the blocking
-- booking starts on another day than the one asked about.
create or replace function public.space_span_text(p_span tsrange, p_day date)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select case when lower(p_span)::date <> p_day then 'на ' || to_char(lower(p_span), 'DD.MM.YYYY') || ' ' else '' end
    || case
         when lower(p_span) = lower(p_span)::date::timestamp and upper(p_span) = (lower(p_span)::date + 1)::timestamp then 'цел ден'
         else 'од ' || to_char(lower(p_span), 'HH24:MI') || ' до ' || to_char(upper(p_span), 'HH24:MI')
       end
$$;

-- "Масата 3 е зафатена во тоа време." / "Масите 3, 4 се зафатени во тоа
-- време." Numbers as the floor plan shows them (lib/venue/floorplan.ts
-- numberTables: guest tables of the hall by created_at, then id). Labels are
-- never used: they can name guests.
create or replace function public.space_tables_message(p_table_ids uuid[])
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with numbered as (
    select e.id, row_number() over (partition by e.room_id order by e.created_at, e.id) as num
    from room_layout_elements e
    where e.element_type = 'table' and e.table_role = 'guest'
      and e.room_id in (select room_id from room_layout_elements where id = any(p_table_ids))
  ),
  names as (
    select coalesce(n.num::text, 'без број') as name, n.num
    from room_layout_elements t
    left join numbered n on n.id = t.id
    where t.id = any(p_table_ids)
  )
  select case
    when count(*) = 1 then format('Масата %s е зафатена во тоа време.', min(name))
    else format('Масите %s се зафатени во тоа време.', string_agg(name, ', ' order by num nulls last, name))
  end
  from names
$$;

-- 2. The rule ---------------------------------------------------------------

-- What is in the way of a booking, as the message to show, or null when
-- there is space. p_whole_hall: a full event (blocked by any event or table
-- reservation in its halls); otherwise a mini event / table reservation
-- (blocked by a full event in the hall, or by its own tables being taken).
-- The excluded event/reservation is the booking itself (on edit); excluding
-- an event also excludes its mini reservation.
create or replace function public.space_conflict(
  p_venue_id uuid,
  p_room_ids uuid[],
  p_span tsrange,
  p_whole_hall boolean,
  p_table_ids uuid[] default null,
  p_table_span tsrange default null,
  p_exclude_event_id uuid default null,
  p_exclude_reservation_id uuid default null
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v record;
  v_ids uuid[];
  v_day date := lower(p_span)::date;
begin
  select r.name as room_name, e.event_type, e.event_type_label, e.seating_mode,
         public.event_span(e.event_date, e.start_time, e.end_time) as span
  into v
  from events e
  join event_rooms er on er.event_id = e.id
  join rooms r on r.id = er.room_id
  where er.room_id = any(p_room_ids)
    and e.venue_id = p_venue_id
    and e.status not in ('cancelled', 'completed')
    and e.id is distinct from p_exclude_event_id
    and (p_whole_hall or e.seating_mode = 'full')
    and e.event_date between v_day - 1 and upper(p_span)::date
    and public.event_span(e.event_date, e.start_time, e.end_time) && p_span
  order by lower(public.event_span(e.event_date, e.start_time, e.end_time)), e.id
  limit 1;
  if found then
    return format(
      'Салата „%s“ е зафатена %s (%s).',
      v.room_name,
      public.space_span_text(v.span, v_day),
      public.space_type_label(v.event_type, v.event_type_label) || case when v.seating_mode = 'mini' then ', мини настан' else '' end
    );
  end if;

  if p_whole_hall then
    select r.name as room_name, public.reservation_span(res.date, res.start_time, res.end_time) as span
    into v
    from reservations res
    join rooms r on r.id = res.room_id
    where res.room_id = any(p_room_ids)
      and res.venue_id = p_venue_id
      and res.event_id is null
      and res.status in ('reserved', 'seated')
      and res.id is distinct from p_exclude_reservation_id
      and res.date between v_day - 1 and upper(p_span)::date
      and public.reservation_span(res.date, res.start_time, res.end_time) && p_span
    order by lower(public.reservation_span(res.date, res.start_time, res.end_time)), res.id
    limit 1;
    if found then
      return format('Салата „%s“ е зафатена %s (резервација на маси).', v.room_name, public.space_span_text(v.span, v_day));
    end if;
  end if;

  if coalesce(cardinality(p_table_ids), 0) > 0 then
    select array_agg(distinct rt.layout_element_id) into v_ids
    from reservation_tables rt
    join reservations res on res.id = rt.reservation_id
    where rt.layout_element_id = any(p_table_ids)
      and rt.active
      and rt.span && coalesce(p_table_span, p_span)
      and rt.reservation_id is distinct from p_exclude_reservation_id
      and (p_exclude_event_id is null or res.event_id is distinct from p_exclude_event_id);
    if v_ids is not null then
      return public.space_tables_message(v_ids);
    end if;
  end if;

  return null;
end;
$$;

create or replace function public.lock_space_rooms(p_room_ids uuid[])
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_room uuid;
begin
  -- Sorted, so two writers touching the same halls never wait on each other in a circle.
  for v_room in select distinct r from unnest(p_room_ids) as r order by r loop
    perform pg_advisory_xact_lock(hashtextextended('venue_space:' || v_room::text, 0));
  end loop;
end;
$$;

create or replace function public.raise_space_conflict(p_message text)
returns void
language plpgsql
set search_path = pg_catalog
as $$
begin
  if p_message is not null then
    raise exception using errcode = '23P01', message = p_message, hint = 'space_conflict';
  end if;
end;
$$;

-- An event's own check, against its halls (or only the given ones: a hall
-- just added to it). Reads the row again, since a deferred trigger may run
-- after later changes in the same transaction.
create or replace function public.check_event_space(p_event_id uuid, p_room_ids uuid[] default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event events%rowtype;
  v_rooms uuid[];
begin
  select * into v_event from events where id = p_event_id;
  if not found or v_event.status in ('cancelled', 'completed') then
    return;
  end if;
  select array_agg(room_id order by room_id) into v_rooms
  from event_rooms
  where event_id = p_event_id and (p_room_ids is null or room_id = any(p_room_ids));
  if v_rooms is null then
    return;
  end if;
  perform public.lock_space_rooms(v_rooms);
  perform public.raise_space_conflict(public.space_conflict(
    v_event.venue_id, v_rooms, public.event_span(v_event.event_date, v_event.start_time, v_event.end_time),
    v_event.seating_mode = 'full', null, null, v_event.id, null
  ));
end;
$$;

-- 3. Triggers -----------------------------------------------------------------

-- Events: deferred to the end of the transaction (create_event_full and
-- update_event_full force it earlier with SET CONSTRAINTS), because an event
-- and its halls are written by separate statements.
create or replace function public.events_check_space()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.check_event_space(new.id);
  return null;
end;
$$;

create or replace function public.event_rooms_check_space()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.check_event_space(new.event_id, array[new.room_id]);
  return null;
end;
$$;

create constraint trigger events_space_insert
  after insert on public.events
  deferrable initially deferred
  for each row execute function public.events_check_space();

create constraint trigger events_space_update
  after update of event_date, start_time, end_time, status, seating_mode on public.events
  deferrable initially deferred
  for each row
  when (
    old.event_date is distinct from new.event_date
    or old.start_time is distinct from new.start_time
    or old.end_time is distinct from new.end_time
    or old.seating_mode is distinct from new.seating_mode
    or (old.status in ('cancelled', 'completed') and new.status not in ('cancelled', 'completed'))
  )
  execute function public.events_check_space();

create constraint trigger event_rooms_space
  after insert or update of room_id on public.event_rooms
  deferrable initially deferred
  for each row execute function public.event_rooms_check_space();

-- Reservations: checked straight away (one statement holds the whole
-- booking). Against full events in the hall; its tables are checked by the
-- two functions below.
create or replace function public.reservations_check_space()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status in ('cancelled', 'completed') then
    return null;
  end if;
  perform public.lock_space_rooms(array[new.room_id]);
  perform public.raise_space_conflict(public.space_conflict(
    new.venue_id, array[new.room_id], public.reservation_span(new.date, new.start_time, new.end_time),
    false, null, null, new.event_id, new.id
  ));
  return null;
end;
$$;

create trigger reservations_space_insert
  after insert on public.reservations
  for each row execute function public.reservations_check_space();

create trigger reservations_space_update
  after update of date, start_time, end_time, status, room_id on public.reservations
  for each row
  when (
    old.date is distinct from new.date
    or old.start_time is distinct from new.start_time
    or old.end_time is distinct from new.end_time
    or old.room_id is distinct from new.room_id
    or (old.status in ('cancelled', 'completed') and new.status not in ('cancelled', 'completed'))
  )
  execute function public.reservations_check_space();

-- 0035's span keepers, now with a readable message before the exclusion
-- constraint would refuse (same SQLSTATE 23P01, so 0174's restore path,
-- which catches exclusion_violation and drops the tables, still works).
create or replace function public.reservation_tables_set_span()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  select public.reservation_span(r.date, r.start_time, r.end_time), r.status not in ('cancelled', 'completed')
  into new.span, new.active
  from public.reservations r
  where r.id = new.reservation_id;
  if new.active and exists (
    select 1 from public.reservation_tables o
    where o.layout_element_id = new.layout_element_id
      and o.reservation_id <> new.reservation_id
      and o.active
      and o.span && new.span
  ) then
    perform public.raise_space_conflict(public.space_tables_message(array[new.layout_element_id]));
  end if;
  return new;
end;
$$;

create or replace function public.reservations_sync_table_spans()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_span tsrange := public.reservation_span(new.date, new.start_time, new.end_time);
  v_taken uuid[];
begin
  -- Only when it moved or came back from cancelled/completed: a status
  -- change between live states never re-checks.
  if new.status not in ('cancelled', 'completed')
     and (old.date is distinct from new.date or old.start_time is distinct from new.start_time
          or old.end_time is distinct from new.end_time or old.status in ('cancelled', 'completed')) then
    select array_agg(distinct rt.layout_element_id) into v_taken
    from public.reservation_tables rt
    where rt.reservation_id = new.id
      and exists (
        select 1 from public.reservation_tables o
        where o.layout_element_id = rt.layout_element_id
          and o.reservation_id <> new.id
          and o.active
          and o.span && v_span
      );
    if v_taken is not null then
      perform public.raise_space_conflict(public.space_tables_message(v_taken));
    end if;
  end if;

  update public.reservation_tables
  set span = v_span,
      active = new.status not in ('cancelled', 'completed')
  where reservation_id = new.id;
  return new;
end;
$$;

-- 4. Pre-check for the forms ---------------------------------------------------

-- The same rule, asked before saving (POST /api/venue/space-check). p_kind:
-- 'full' / 'mini' (an event, event_span) or 'reservation' (reservation_span).
-- Staff of the venue only.
create or replace function public.venue_space_check(
  p_venue_id uuid,
  p_kind text,
  p_room_ids uuid[],
  p_date date,
  p_start time,
  p_end time,
  p_table_ids uuid[] default null,
  p_exclude_event_id uuid default null,
  p_exclude_reservation_id uuid default null
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_table_span tsrange;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or is_venue_staff_for(p_venue_id)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_kind not in ('full', 'mini', 'reservation') then
    raise exception 'Invalid kind: %', p_kind using errcode = '22023';
  end if;
  if coalesce(cardinality(p_room_ids), 0) = 0 or p_date is null then
    return null;
  end if;
  -- Only this venue's halls.
  if exists (select 1 from unnest(p_room_ids) as r where not exists (select 1 from rooms where id = r and venue_id = p_venue_id)) then
    raise exception 'Room of another venue' using errcode = '42501';
  end if;
  v_table_span := case when p_start is null then null else public.reservation_span(p_date, p_start, p_end) end;
  return public.space_conflict(
    p_venue_id,
    p_room_ids,
    case when p_kind = 'reservation' then v_table_span else public.event_span(p_date, p_start, p_end) end,
    p_kind = 'full',
    case when p_kind = 'full' then null else p_table_ids end,
    v_table_span,
    p_exclude_event_id,
    p_exclude_reservation_id
  );
end;
$$;

-- 5. Events: create and edit ----------------------------------------------------

-- update_event_full (0124 body) + space: the event's own check runs before
-- the function returns (SET CONSTRAINTS), and a mini event's reservation
-- follows its event in the same transaction (decision 2): date and times
-- move with it; a new hall needs its tables chosen there (p_table_ids),
-- unless it has none yet. Taken tables or a full event in the way refuse
-- the whole save. p_table_ids (new, default null) also replaces the tables
-- of a mini event that stays in its hall.
drop function public.update_event_full(uuid, uuid, text, date, time, time, text, text, int, uuid[], uuid[], uuid[]);

create function public.update_event_full(
  p_event_id uuid,
  p_venue_id uuid,
  p_couple_names text,
  p_event_date date,
  p_start_time time,
  p_end_time time,
  p_event_type text,
  p_status text,
  p_guest_count_estimate int,
  p_room_ids uuid[],
  p_added_menu_ids uuid[],
  p_removed_menu_ids uuid[],
  p_table_ids uuid[] default null
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_mode text;
  v_res reservations%rowtype;
  v_room uuid;
begin
  select seating_mode into v_mode from events where id = p_event_id and venue_id = p_venue_id for update;
  if not found then
    return false;
  end if;
  if v_mode = 'mini' then
    if coalesce(array_length(p_room_ids, 1), 0) <> 1 then
      raise exception using errcode = '22023', message = 'Мини настанот е во една сала.', hint = 'space_conflict';
    end if;
    if p_start_time is null then
      raise exception using errcode = '22023', message = 'Мини настанот треба да има почеток.', hint = 'space_conflict';
    end if;
  end if;

  update events set
    couple_names = p_couple_names,
    event_date = p_event_date,
    start_time = p_start_time,
    end_time = p_end_time,
    event_type = p_event_type,
    status = p_status,
    guest_count_estimate = p_guest_count_estimate
  where id = p_event_id and venue_id = p_venue_id;

  delete from event_rooms
  where event_id = p_event_id
    and not (room_id = any(coalesce(p_room_ids, array[]::uuid[])));

  insert into event_rooms (event_id, room_id)
  select p_event_id, r
  from unnest(coalesce(p_room_ids, array[]::uuid[])) as r
  where not exists (select 1 from event_rooms er where er.event_id = p_event_id and er.room_id = r);

  if v_mode = 'mini' then
    select * into v_res from reservations where event_id = p_event_id for update;
    if found then
      v_room := p_room_ids[1];
      if v_room is distinct from v_res.room_id then
        if p_table_ids is null and exists (select 1 from reservation_tables where reservation_id = v_res.id) then
          raise exception using errcode = '23P01', message = 'Изберете маси во новата сала.', hint = 'space_conflict';
        end if;
        delete from reservation_tables where reservation_id = v_res.id;
      elsif p_table_ids is not null then
        delete from reservation_tables where reservation_id = v_res.id;
      end if;

      update reservations
      set room_id = v_room, date = p_event_date, start_time = p_start_time, end_time = p_end_time
      where id = v_res.id
        and (room_id, date, start_time, end_time) is distinct from (v_room, p_event_date, p_start_time, p_end_time);

      if p_table_ids is not null then
        if exists (
          select 1 from unnest(p_table_ids) as t
          where not exists (select 1 from room_layout_elements e where e.id = t and e.room_id = v_room and e.element_type = 'table')
        ) then
          raise exception 'A table outside the event''s hall' using errcode = '22023';
        end if;
        insert into reservation_tables (reservation_id, layout_element_id)
        select v_res.id, t from (select distinct unnest(p_table_ids) as t) as d;
      end if;
    end if;
  end if;

  delete from event_menu_templates
  where event_id = p_event_id
    and menu_template_id = any(coalesce(p_removed_menu_ids, array[]::uuid[]));

  insert into event_menu_templates (event_id, menu_template_id)
  select p_event_id, m
  from (select distinct unnest(coalesce(p_added_menu_ids, array[]::uuid[])) as m) as d
  where not exists (select 1 from event_menu_templates em where em.event_id = p_event_id and em.menu_template_id = d.m);

  delete from menu_templates
  where venue_id = p_venue_id
    and event_id = p_event_id
    and id = any(coalesce(p_removed_menu_ids, array[]::uuid[]))
    and not (id = any(coalesce(p_added_menu_ids, array[]::uuid[])));

  -- The space check now, inside this call, rather than at commit.
  set constraints public.events_space_insert, public.events_space_update, public.event_rooms_space immediate;
  return true;
end;
$$;
revoke all on function public.update_event_full(uuid, uuid, text, date, time, time, text, text, int, uuid[], uuid[], uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.update_event_full(uuid, uuid, text, date, time, time, text, text, int, uuid[], uuid[], uuid[], uuid[]) to service_role;

-- 6. Grants -------------------------------------------------------------------

revoke all on function public.event_span(date, time, time) from public, anon;
revoke all on function public.space_type_label(text, text) from public, anon;
revoke all on function public.space_span_text(tsrange, date) from public, anon;
revoke all on function public.space_tables_message(uuid[]) from public, anon;
revoke all on function public.space_conflict(uuid, uuid[], tsrange, boolean, uuid[], tsrange, uuid, uuid) from public, anon, authenticated;
revoke all on function public.lock_space_rooms(uuid[]) from public, anon;
revoke all on function public.raise_space_conflict(text) from public, anon;
revoke all on function public.check_event_space(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.events_check_space() from public, anon, authenticated;
revoke all on function public.event_rooms_check_space() from public, anon, authenticated;
revoke all on function public.reservations_check_space() from public, anon, authenticated;
revoke all on function public.venue_space_check(uuid, text, uuid[], date, time, time, uuid[], uuid, uuid) from public, anon;
grant execute on function public.event_span(date, time, time) to authenticated, service_role;
grant execute on function public.space_type_label(text, text) to authenticated, service_role;
grant execute on function public.space_span_text(tsrange, date) to authenticated, service_role;
-- Table numbers only; the 0035 span triggers run as the caller.
grant execute on function public.space_tables_message(uuid[]) to authenticated, service_role;
grant execute on function public.space_conflict(uuid, uuid[], tsrange, boolean, uuid[], tsrange, uuid, uuid) to service_role;
-- Called from the 0035 span triggers, which run as the caller (staff writes from the browser).
grant execute on function public.lock_space_rooms(uuid[]) to authenticated, service_role;
grant execute on function public.raise_space_conflict(text) to authenticated, service_role;
grant execute on function public.check_event_space(uuid, uuid[]) to service_role;
grant execute on function public.venue_space_check(uuid, text, uuid[], date, time, time, uuid[], uuid, uuid) to authenticated, service_role;

commit;
