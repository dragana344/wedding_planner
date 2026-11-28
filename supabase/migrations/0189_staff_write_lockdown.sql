-- 0189: group C final review, part 1 — staff writes the browser should not
-- be able to make, and the space rules' loose ends.
--
-- 1. Deletes of halls, floor-plan elements, table types, dishes and menu
--    packages go through manager routes only (service role). A hall with a
--    live event or reservation, or a table a live reservation or a
--    live event's seating uses, is refused instead of cascading them away.
--    The floor plan's undo/redo and "Вчитај план" replaced elements by
--    deleting them from the browser; they now run here, in place (same ids,
--    so a table's reservations stay on it) and with the same refusal.
-- 2. Reservations: staff no longer update any column from the browser
--    (every change goes through the audited routes). Their tables are added
--    only by the booking form's own first insert; anything after that is
--    the tables route, now one transaction (replace_reservation_tables).
-- 3. A mini event's reservation moves only when the event's date, time or
--    hall really changed, and before a restore re-checks it (never against
--    the old slot); a taken table now refuses the restore with its message
--    instead of being dropped silently. Old mini reservations are aligned
--    with their event where the slot is free.
-- 4. Paid in total can never be below the deposit (checked on the row).
-- 5. A booking the form discarded leaves a matching 'reservation_discarded'
--    audit row, so its 'reservation_created' row is not a phantom.
-- 6. Space messages say "настан" for "Друго" (its label can name someone);
--    the space helpers are no longer callable by any signed-in user.

begin;

-- 1. Deletes behind manager routes -------------------------------------------

revoke delete on public.rooms, public.room_layout_elements, public.table_types, public.menu_items, public.menu_templates
  from authenticated, anon;
drop policy if exists "venue staff delete own standard menu templates" on public.menu_templates;

-- Whether removing these floor-plan elements would take something live with
-- it: 'reservations' (a reservation not yet over holds one of them) or
-- 'seating' (a live event's guests are seated at one), else null.
create or replace function public.room_elements_in_use(p_element_ids uuid[])
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamp := now() at time zone 'Europe/Skopje';
begin
  if coalesce(cardinality(p_element_ids), 0) = 0 then
    return null;
  end if;
  if exists (
    select 1 from reservation_tables rt
    join reservations r on r.id = rt.reservation_id
    where rt.layout_element_id = any(p_element_ids)
      and r.status in ('reserved', 'seated')
      and upper(public.reservation_span(r.date, r.start_time, r.end_time)) > v_now
  ) then
    return 'reservations';
  end if;
  if exists (
    select 1 from event_seat_assignments sa
    join events e on e.id = sa.event_id
    where sa.layout_element_id = any(p_element_ids)
      and e.status not in ('cancelled', 'completed')
      and upper(public.event_span(e.event_date, e.start_time, e.end_time)) > v_now
  ) then
    return 'seating';
  end if;
  return null;
end;
$$;

-- DELETE /api/venue/rooms/[id]. Refused while the hall has an event or a
-- reservation that hasn't ended; what's left (history) goes with it.
-- Returns null when the hall isn't this venue's, {refused} or what went.
create or replace function public.delete_room_checked(p_venue_id uuid, p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamp := now() at time zone 'Europe/Skopje';
  v_name text;
  v_events boolean;
  v_reservations boolean;
  v_past_events int;
  v_past_reservations int;
begin
  if not exists (select 1 from rooms where id = p_room_id and venue_id = p_venue_id) then
    return null;
  end if;
  -- The hall's space lock first (bookings take it too), then the row.
  perform public.lock_space_rooms(array[p_room_id]);
  select name into v_name from rooms where id = p_room_id and venue_id = p_venue_id for update;
  if not found then
    return null;
  end if;

  v_events := exists (
    select 1 from event_rooms er join events e on e.id = er.event_id
    where er.room_id = p_room_id
      and e.status not in ('cancelled', 'completed')
      and upper(public.event_span(e.event_date, e.start_time, e.end_time)) > v_now
  );
  v_reservations := exists (
    select 1 from reservations r
    where r.room_id = p_room_id
      and r.status in ('reserved', 'seated')
      and upper(public.reservation_span(r.date, r.start_time, r.end_time)) > v_now
  );
  if v_events or v_reservations then
    return jsonb_build_object('refused', format('Салата има закажани %s — прво преместете ги.',
      case when v_events and v_reservations then 'настани и резервации' when v_events then 'настани' else 'резервации' end));
  end if;

  select count(*) into v_past_events from event_rooms where room_id = p_room_id;
  select count(*) into v_past_reservations from reservations where room_id = p_room_id;
  delete from rooms where id = p_room_id;
  return jsonb_build_object('name', v_name, 'past_events', v_past_events, 'past_reservations', v_past_reservations);
end;
$$;

-- DELETE /api/venue/rooms/[id]/elements/[elementId]: one floor-plan element.
create or replace function public.delete_room_element_checked(p_venue_id uuid, p_element_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_el room_layout_elements%rowtype;
  v_use text;
  v_number int;
begin
  select e.* into v_el from room_layout_elements e join rooms r on r.id = e.room_id
  where e.id = p_element_id and r.venue_id = p_venue_id;
  if not found then
    return null;
  end if;
  perform public.lock_space_rooms(array[v_el.room_id]);
  v_use := public.room_elements_in_use(array[p_element_id]);
  if v_use = 'reservations' then
    return jsonb_build_object('refused', 'Масата има закажани резервации — прво преместете ги.');
  elsif v_use = 'seating' then
    return jsonb_build_object('refused', 'На масата има седнати гости за претстоен настан — прво преместете ги.');
  end if;

  -- Its floor-plan number, for the audit row (lib/venue/floorplan.ts numberTables).
  select n.num into v_number from (
    select id, row_number() over (order by created_at, id) as num
    from room_layout_elements
    where room_id = v_el.room_id and element_type = 'table' and table_role = 'guest'
  ) n where n.id = p_element_id;

  delete from room_layout_elements where id = p_element_id;
  return jsonb_build_object('room_id', v_el.room_id, 'element_type', v_el.element_type,
    'table_role', v_el.table_role, 'table_number', v_number);
end;
$$;

-- Undo/redo of the room floor plan (0140 body), now in place: elements kept
-- by the snapshot keep their row (and so their reservations), missing ones
-- are added back with their id, and only elements the snapshot no longer
-- has are removed — refused when that would take a live reservation or
-- seating with it. created_at follows the snapshot's order, as before, so
-- "Маса N" numbers come back as they were. Also restores a decoration's
-- shape (0145), which the old body left out.
create or replace function public.restore_room_layout(p_room_id uuid, p_elements jsonb, p_fixed jsonb)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_removed uuid[];
  v_use text;
begin
  perform public.lock_space_rooms(array[p_room_id]);

  select array_agg(e.id) into v_removed
  from room_layout_elements e
  where e.room_id = p_room_id
    and not exists (
      select 1 from jsonb_array_elements(coalesce(p_elements, '[]'::jsonb)) as x(value)
      where x.value->>'id' = e.id::text
    );
  v_use := public.room_elements_in_use(v_removed);
  if v_use is not null then
    raise exception using errcode = 'P0001', message = case v_use
      when 'reservations' then 'Тоа би избришало маса со закажани резервации — прво преместете ги.'
      else 'Тоа би избришало маса со седнати гости за претстоен настан — прво преместете ги.'
    end;
  end if;
  delete from room_layout_elements where id = any(coalesce(v_removed, array[]::uuid[]));

  insert into room_layout_elements (id, room_id, element_type, table_type_id, x_cm, y_cm, width_cm, length_cm,
                                    rotation_deg, label, group_id, table_role, shape, created_at)
  select coalesce(e.id, gen_random_uuid()), p_room_id, e.element_type,
         (select tt.id from table_types tt where tt.id = e.table_type_id and tt.room_id = p_room_id),
         e.x_cm, e.y_cm, e.width_cm, e.length_cm, coalesce(e.rotation_deg, 0), e.label, e.group_id,
         coalesce(e.table_role, 'guest'), e.shape, now() + (x.ord * interval '1 millisecond')
  from jsonb_array_elements(coalesce(p_elements, '[]'::jsonb)) with ordinality as x(value, ord)
  cross join lateral jsonb_to_record(x.value) as e(
    id uuid, element_type text, table_type_id uuid, x_cm numeric, y_cm numeric,
    width_cm numeric, length_cm numeric, rotation_deg numeric, label text, group_id uuid, table_role text, shape text
  )
  on conflict (id) do update set
    element_type = excluded.element_type,
    table_type_id = excluded.table_type_id,
    x_cm = excluded.x_cm,
    y_cm = excluded.y_cm,
    width_cm = excluded.width_cm,
    length_cm = excluded.length_cm,
    rotation_deg = excluded.rotation_deg,
    label = excluded.label,
    group_id = excluded.group_id,
    table_role = excluded.table_role,
    shape = excluded.shape,
    created_at = excluded.created_at
  where room_layout_elements.room_id = p_room_id;

  delete from room_fixed_elements where room_id = p_room_id;
  insert into room_fixed_elements (id, room_id, element_type, x_cm, y_cm, width_cm, height_cm, rotation_deg, label, created_at)
  select coalesce(f.id, gen_random_uuid()), p_room_id, f.element_type, f.x_cm, f.y_cm, f.width_cm, f.height_cm,
         coalesce(f.rotation_deg, 0), f.label, now() + (y.ord * interval '1 millisecond')
  from jsonb_array_elements(coalesce(p_fixed, '[]'::jsonb)) with ordinality as y(value, ord)
  cross join lateral jsonb_to_record(y.value) as f(
    id uuid, element_type text, x_cm numeric, y_cm numeric, width_cm numeric, height_cm numeric,
    rotation_deg numeric, label text
  );
end;
$$;

-- "Вчитај план" (lib/venue/room-presets.ts loadRoomPreset, moved here): the
-- room's fixed and movable elements become a fresh copy of the preset (new
-- ids, created_at in the preset's order). Refused while a current table
-- has a live reservation or seating. Null when the hall or preset isn't
-- this venue's.
create or replace function public.load_room_preset_checked(p_venue_id uuid, p_room_id uuid, p_preset_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_snapshot jsonb;
  v_current uuid[];
  v_use text;
begin
  select p.snapshot into v_snapshot
  from room_layout_presets p join rooms r on r.id = p.room_id
  where p.id = p_preset_id and p.room_id = p_room_id and r.venue_id = p_venue_id;
  if not found then
    return null;
  end if;
  perform public.lock_space_rooms(array[p_room_id]);

  select array_agg(id) into v_current from room_layout_elements where room_id = p_room_id;
  v_use := public.room_elements_in_use(v_current);
  if v_use = 'reservations' then
    return jsonb_build_object('refused', 'Постојат резервации за моментално поставените маси. Откажете ги или преместете ги пред да вчитате друг план.');
  elsif v_use = 'seating' then
    return jsonb_build_object('refused', 'На моментално поставените маси има седнати гости за претстоен настан. Преместете ги пред да вчитате друг план.');
  end if;

  delete from room_fixed_elements where room_id = p_room_id;
  delete from room_layout_elements where room_id = p_room_id;

  insert into room_fixed_elements (room_id, element_type, x_cm, y_cm, width_cm, height_cm, rotation_deg, label)
  select p_room_id, f.element_type, f.x_cm, f.y_cm, f.width_cm, f.height_cm, coalesce(f.rotation_deg, 0), f.label
  from jsonb_to_recordset(coalesce(v_snapshot->'fixed', '[]'::jsonb)) as f(
    element_type text, x_cm numeric, y_cm numeric, width_cm numeric, height_cm numeric, rotation_deg numeric, label text
  );

  insert into room_layout_elements (room_id, element_type, table_type_id, x_cm, y_cm, width_cm, length_cm,
                                    rotation_deg, label, group_id, table_role, shape, created_at)
  select p_room_id, e.element_type,
         (select tt.id from table_types tt where tt.id = e.table_type_id and tt.room_id = p_room_id),
         e.x_cm, e.y_cm, e.width_cm, e.length_cm, coalesce(e.rotation_deg, 0), e.label, e.group_id,
         coalesce(e.table_role, 'guest'), e.shape, now() + (x.ord * interval '1 millisecond')
  from jsonb_array_elements(coalesce(v_snapshot->'elements', '[]'::jsonb)) with ordinality as x(value, ord)
  cross join lateral jsonb_to_record(x.value) as e(
    element_type text, table_type_id uuid, x_cm numeric, y_cm numeric, width_cm numeric, length_cm numeric,
    rotation_deg numeric, label text, group_id uuid, table_role text, shape text
  );
  return jsonb_build_object('ok', true);
end;
$$;

-- 2. Reservations ---------------------------------------------------------------

-- No browser updates at all: status, tables and deletes have their routes.
revoke update on public.reservations from authenticated, anon;
-- The booking form inserts; it never picks the id, the time it was made
-- (the tables rule below trusts it) or a mini event link.
revoke insert on public.reservations from authenticated, anon;
grant insert (venue_id, room_id, guest_name, phone, email, date, start_time, end_time, party_size, status, event_type, note, server_name)
  on public.reservations to authenticated;

-- The booking form's own tables: only right after it made the booking, and
-- only while it has none (one insert with all of them). The STABLE body
-- sees the table as it was before that insert, so its own rows don't count.
create or replace function public.reservation_tables_first_claim(p_reservation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
      select 1 from reservations r
      where r.id = p_reservation_id
        and r.event_id is null
        and r.created_at > now() - interval '5 minutes'
        and is_venue_staff_for(r.venue_id)
    )
    and not exists (select 1 from reservation_tables t where t.reservation_id = p_reservation_id)
$$;

drop policy "venue staff manage own reservation tables" on public.reservation_tables;
create policy "venue staff read own reservation tables" on public.reservation_tables
  for select
  using (exists (
    select 1 from reservations
    join room_layout_elements on room_layout_elements.id = reservation_tables.layout_element_id
    where reservations.id = reservation_tables.reservation_id
      and is_venue_staff_for(reservations.venue_id)
      and room_layout_elements.room_id = reservations.room_id
  ));
create policy "venue staff add tables to a new booking" on public.reservation_tables
  for insert
  with check (
    exists (
      select 1 from reservations
      join room_layout_elements on room_layout_elements.id = reservation_tables.layout_element_id
      where reservations.id = reservation_tables.reservation_id
        and is_venue_staff_for(reservations.venue_id)
        and room_layout_elements.room_id = reservations.room_id
    )
    and public.reservation_tables_first_claim(reservation_id)
  );
revoke update, delete on public.reservation_tables from authenticated, anon;

-- PUT /api/venue/reservations/[id]/tables: the whole replace in one
-- transaction under the hall's lock. A taken table (0186's span trigger)
-- refuses all of it, so a mini event is never left without tables.
create or replace function public.replace_reservation_tables(p_venue_id uuid, p_reservation_id uuid, p_table_ids uuid[])
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res reservations%rowtype;
begin
  select * into v_res from reservations where id = p_reservation_id and venue_id = p_venue_id;
  if not found then
    return false;
  end if;
  perform public.lock_space_rooms(array[v_res.room_id]);
  select * into v_res from reservations where id = p_reservation_id for update;
  if v_res.status in ('cancelled', 'completed') then
    raise exception using errcode = 'P0001', message = 'Масите се менуваат само на активна резервација.';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_table_ids, array[]::uuid[])) as t
    where not exists (select 1 from room_layout_elements e where e.id = t and e.room_id = v_res.room_id and e.element_type = 'table')
  ) then
    raise exception using errcode = 'P0001', message = 'Една или повеќе маси не се во оваа сала.';
  end if;

  delete from reservation_tables where reservation_id = v_res.id;
  insert into reservation_tables (reservation_id, layout_element_id)
  select v_res.id, t from (select distinct unnest(coalesce(p_table_ids, array[]::uuid[])) as t) as d;
  return true;
end;
$$;

-- 0178 body + an audit row: the booking form removes a booking whose tables
-- it couldn't claim; its 'reservation_created' row gets a matching
-- 'reservation_discarded' (Известувања hides both).
create or replace function public.discard_unbooked_reservation(p_reservation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res reservations%rowtype;
begin
  delete from reservations r
  where r.id = p_reservation_id
    and r.event_id is null
    and r.created_at > now() - interval '5 minutes'
    and (coalesce(auth.role(), '') = 'service_role' or is_venue_staff_for(r.venue_id))
    and not exists (select 1 from reservation_tables t where t.reservation_id = r.id)
  returning r.* into v_res;
  if v_res.id is null then
    return false;
  end if;
  insert into audit_log (actor_type, actor_id, action, venue_id, target_id, details, staff_name)
  values (
    case when auth.uid() is null then 'system' else 'staff' end, auth.uid(), 'reservation_discarded', v_res.venue_id, v_res.id,
    jsonb_build_object('date', v_res.date, 'start_time', v_res.start_time, 'room_id', v_res.room_id),
    nullif(left(btrim(coalesce(v_res.server_name, '')), 40), '')
  );
  return true;
end;
$$;

-- 3. Mini events: the reservation follows only a real move ------------------------

-- The mini event's reservation to the event's hall, date and times, with
-- its tables (0186's update_event_full step, moved out). A new hall needs
-- its tables chosen there, unless the reservation has none.
create or replace function public.follow_mini_reservation(
  p_event_id uuid, p_room uuid, p_date date, p_start time, p_end time, p_table_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_res reservations%rowtype;
begin
  select * into v_res from reservations where event_id = p_event_id for update;
  if not found then
    return;
  end if;
  if p_room is distinct from v_res.room_id then
    if p_table_ids is null and exists (select 1 from reservation_tables where reservation_id = v_res.id) then
      raise exception using errcode = '23P01', message = 'Изберете маси во новата сала.', hint = 'space_conflict';
    end if;
    delete from reservation_tables where reservation_id = v_res.id;
  elsif p_table_ids is not null then
    delete from reservation_tables where reservation_id = v_res.id;
  end if;

  update reservations
  set room_id = p_room, date = p_date, start_time = p_start, end_time = p_end
  where id = v_res.id
    and (room_id, date, start_time, end_time) is distinct from (p_room, p_date, p_start, p_end);

  if p_table_ids is not null then
    if exists (
      select 1 from unnest(p_table_ids) as t
      where not exists (select 1 from room_layout_elements e where e.id = t and e.room_id = p_room and e.element_type = 'table')
    ) then
      raise exception 'A table outside the event''s hall' using errcode = '22023';
    end if;
    insert into reservation_tables (reservation_id, layout_element_id)
    select v_res.id, t from (select distinct unnest(p_table_ids) as t) as d;
  end if;
end;
$$;

-- update_event_full (0186 body). The reservation moves only when the
-- event's date, times or hall changed, or new tables were picked. When the
-- event stays (or becomes) active it moves first, so a restore re-checks
-- the booking at its new slot; when the event is cancelled or completed
-- in the same save, the status goes first and the inactive booking moves
-- without checks.
create or replace function public.update_event_full(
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
  v_ev events%rowtype;
  v_old_room uuid;
  v_follow boolean := false;
  v_inactive boolean := p_status in ('cancelled', 'completed');
begin
  select * into v_ev from events where id = p_event_id and venue_id = p_venue_id for update;
  if not found then
    return false;
  end if;
  if v_ev.seating_mode = 'mini' then
    if coalesce(array_length(p_room_ids, 1), 0) <> 1 then
      raise exception using errcode = '22023', message = 'Мини настанот е во една сала.', hint = 'space_conflict';
    end if;
    if p_start_time is null then
      raise exception using errcode = '22023', message = 'Мини настанот треба да има почеток.', hint = 'space_conflict';
    end if;
    select room_id into v_old_room from event_rooms where event_id = p_event_id order by room_id limit 1;
    v_follow := p_table_ids is not null
      or v_old_room is distinct from p_room_ids[1]
      or v_ev.event_date is distinct from p_event_date
      or v_ev.start_time is distinct from p_start_time
      or v_ev.end_time is distinct from p_end_time;
  end if;

  if v_follow and not v_inactive then
    perform public.follow_mini_reservation(p_event_id, p_room_ids[1], p_event_date, p_start_time, p_end_time, p_table_ids);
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

  if v_follow and v_inactive then
    perform public.follow_mini_reservation(p_event_id, p_room_ids[1], p_event_date, p_start_time, p_end_time, p_table_ids);
  end if;

  delete from event_rooms
  where event_id = p_event_id
    and not (room_id = any(coalesce(p_room_ids, array[]::uuid[])));

  insert into event_rooms (event_id, room_id)
  select p_event_id, r
  from unnest(coalesce(p_room_ids, array[]::uuid[])) as r
  where not exists (select 1 from event_rooms er where er.event_id = p_event_id and er.room_id = r);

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

-- events_sync_mini_reservation (0187 body): reopening books the tables
-- again or refuses with the tables' message (0186) — it no longer drops
-- taken tables without a word.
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
  elsif new.status = 'completed' then
    update reservations set status = 'completed'
    where event_id = new.id and status in ('reserved', 'seated');
  elsif old.status in ('cancelled', 'completed') then
    update reservations set status = 'reserved' where event_id = new.id and status = old.status;
  end if;
  return new;
end;
$$;

-- One-off: mini reservations left in another hall or at another time than
-- their event (room edits never moved them before 0186). Aligned where the
-- slot is free; one that would need new tables (another hall, with tables)
-- or whose slot is taken stays as it is and is listed.
do $$
declare
  v record;
  v_aligned int := 0;
  v_left int := 0;
begin
  for v in
    select e.id as event_id, e.event_date, e.start_time, e.end_time, er.room_id,
           r.id as res_id, r.room_id as res_room,
           exists (select 1 from reservation_tables t where t.reservation_id = r.id) as has_tables
    from events e
    join reservations r on r.event_id = e.id
    join event_rooms er on er.event_id = e.id
    where e.seating_mode = 'mini'
      and e.status <> 'completed' and r.status <> 'completed'
      and (select count(*) from event_rooms x where x.event_id = e.id) = 1
      and (r.room_id, r.date, r.start_time, r.end_time) is distinct from (er.room_id, e.event_date, e.start_time, e.end_time)
    order by e.event_date, e.id
  loop
    if v.start_time is null or (v.room_id <> v.res_room and v.has_tables) then
      v_left := v_left + 1;
      raise notice 'mini reservation left as is (needs tables or a start time): event %', v.event_id;
      continue;
    end if;
    begin
      update reservations
      set room_id = v.room_id, date = v.event_date, start_time = v.start_time, end_time = v.end_time
      where id = v.res_id;
      v_aligned := v_aligned + 1;
    exception when others then
      v_left := v_left + 1;
      raise notice 'mini reservation left as is (%): event %', sqlerrm, v.event_id;
    end;
  end loop;
  raise notice 'mini reservations aligned with their event: %, left as is: %', v_aligned, v_left;
end;
$$;

-- 4. Paid in total covers the deposit ---------------------------------------------

alter table public.events
  add constraint events_paid_covers_deposit
    check (amount_paid is null or deposit_paid is null or amount_paid >= deposit_paid);

-- 5. Space messages and helpers ---------------------------------------------------

-- "Друго" (and anything unknown) reads "настан": the venue's own label can
-- name the couple.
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
    else 'настан'
  end
$$;

-- The 0035/0186 span keepers run as their owner now, so the helpers they
-- call need no grant for signed-in users. Running as owner, the tables
-- check would see other venues' bookings: a signed-in caller who isn't
-- staff of the reservation's venue gets no check (RLS refuses the row), so
-- it can't learn whether another venue's table is taken; nor does a table
-- of another hall than the booking's (RLS refuses that row too).
create or replace function public.reservation_tables_set_span()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_venue uuid;
  v_room uuid;
begin
  select public.reservation_span(r.date, r.start_time, r.end_time), r.status not in ('cancelled', 'completed'), r.venue_id, r.room_id
  into new.span, new.active, v_venue, v_room
  from public.reservations r
  where r.id = new.reservation_id;
  if new.active
     and (coalesce(auth.role(), '') <> 'authenticated'
          or (public.is_venue_staff_for(v_venue)
              and exists (select 1 from public.room_layout_elements e where e.id = new.layout_element_id and e.room_id = v_room)))
     and exists (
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
alter function public.reservations_sync_table_spans() security definer;
revoke all on function public.reservation_tables_set_span() from public, anon, authenticated;
revoke all on function public.reservations_sync_table_spans() from public, anon, authenticated;
revoke execute on function public.space_tables_message(uuid[]) from authenticated;
revoke execute on function public.lock_space_rooms(uuid[]) from authenticated;
revoke execute on function public.raise_space_conflict(text) from authenticated;

-- 6. Grants -----------------------------------------------------------------------

revoke all on function public.room_elements_in_use(uuid[]) from public, anon, authenticated;
revoke all on function public.delete_room_checked(uuid, uuid) from public, anon, authenticated;
revoke all on function public.delete_room_element_checked(uuid, uuid) from public, anon, authenticated;
revoke all on function public.restore_room_layout(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.load_room_preset_checked(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.replace_reservation_tables(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.follow_mini_reservation(uuid, uuid, date, time, time, uuid[]) from public, anon, authenticated;
revoke all on function public.reservation_tables_first_claim(uuid) from public, anon;
grant execute on function public.room_elements_in_use(uuid[]) to service_role;
grant execute on function public.delete_room_checked(uuid, uuid) to service_role;
grant execute on function public.delete_room_element_checked(uuid, uuid) to service_role;
grant execute on function public.restore_room_layout(uuid, jsonb, jsonb) to service_role;
grant execute on function public.load_room_preset_checked(uuid, uuid, uuid) to service_role;
grant execute on function public.replace_reservation_tables(uuid, uuid, uuid[]) to service_role;
grant execute on function public.reservation_tables_first_claim(uuid) to authenticated, service_role;

commit;
