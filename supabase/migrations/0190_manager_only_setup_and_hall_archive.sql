-- 0190: group C final review, part 2 — halls, floor plans, table types and
-- menus are changed by a manager only, and hall history is never lost.
--
-- 1. Staff no longer insert or update halls, floor-plan elements (movable
--    and fixed), table types, saved plans, dishes, packages or package
--    dishes from the browser. Every change goes through a manager route
--    (service role, audited with the manager's name). Reading stays as is.
-- 2. A hall with any history (an event, a reservation or a deleted event's
--    record, past or cancelled included) is archived instead of deleted:
--    rooms.archived_at. It stays on past events, reports and search, takes
--    no new event or booking, and the venue can restore it ("Врати"). Only a
--    hall with no history at all is deleted.
-- 3. The same for a table with booking history: room_layout_elements.
--    archived_at hides it from the plan (and new bookings), its old
--    reservations keep their table. Delete, undo/redo and "Вчитај план"
--    archive such a table instead of deleting it; undo/redo brings it back.

-- 1. Archive columns ------------------------------------------------------------

alter table public.rooms add column if not exists archived_at timestamptz;
alter table public.room_layout_elements add column if not exists archived_at timestamptz;
comment on column public.rooms.archived_at is
  'Set when a hall with history is "deleted" (0190): hidden from pickers and new bookings, kept on past events.';
comment on column public.room_layout_elements.archived_at is
  'Set when a table with booking history leaves the plan (0190): hidden from the plan, its past bookings keep it.';

-- 2. No browser writes ------------------------------------------------------------

revoke insert, update, delete, truncate, references, trigger on
  public.rooms, public.room_layout_elements, public.room_fixed_elements, public.table_types,
  public.room_layout_presets, public.menu_items, public.menu_templates, public.menu_template_items
  from authenticated, anon;

-- The "manage" (FOR ALL) policies become read-only ones; the menu tables'
-- separate write policies go.
drop policy if exists "venue staff manage own rooms" on public.rooms;
create policy "venue staff read own rooms" on public.rooms
  for select using (public.is_venue_staff_for(venue_id));

drop policy if exists "venue staff manage own room layout elements" on public.room_layout_elements;
create policy "venue staff read own room layout elements" on public.room_layout_elements
  for select using (exists (select 1 from public.rooms where rooms.id = room_layout_elements.room_id and public.is_venue_staff_for(rooms.venue_id)));

drop policy if exists "venue staff manage own room fixed elements" on public.room_fixed_elements;
create policy "venue staff read own room fixed elements" on public.room_fixed_elements
  for select using (exists (select 1 from public.rooms where rooms.id = room_fixed_elements.room_id and public.is_venue_staff_for(rooms.venue_id)));

drop policy if exists "venue staff manage own table types" on public.table_types;
create policy "venue staff read own table types" on public.table_types
  for select using (exists (select 1 from public.rooms where rooms.id = table_types.room_id and public.is_venue_staff_for(rooms.venue_id)));

drop policy if exists "venue staff manage own room presets" on public.room_layout_presets;
create policy "venue staff read own room presets" on public.room_layout_presets
  for select using (exists (select 1 from public.rooms where rooms.id = room_layout_presets.room_id and public.is_venue_staff_for(rooms.venue_id)));

drop policy if exists "venue staff manage own menu items" on public.menu_items;
create policy "venue staff read own menu items" on public.menu_items
  for select using (public.is_venue_staff_for(venue_id));

drop policy if exists "venue staff insert own standard menu templates" on public.menu_templates;
drop policy if exists "venue staff update own standard menu templates" on public.menu_templates;
drop policy if exists "venue staff insert own standard menu template items" on public.menu_template_items;
drop policy if exists "venue staff update own standard menu template items" on public.menu_template_items;
drop policy if exists "venue staff delete own standard menu template items" on public.menu_template_items;

-- A package's dishes are replaced by the manager routes only.
revoke execute on function public.replace_menu_template_items(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.replace_menu_template_items(uuid, uuid[]) to service_role;

-- 3. Halls: archive, never lose history -----------------------------------------------

-- DELETE /api/venue/rooms/[id] (0189 body). Still refused while the hall
-- has an event or reservation that hasn't ended. A hall with any history
-- (events of any status, reservations, a deleted event's record) is
-- archived; only one with none is deleted. Null when it isn't this venue's.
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
  v_deleted_events int;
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
  select count(*) into v_deleted_events from deleted_event_records where p_room_id = any(room_ids);
  if v_past_events + v_past_reservations + v_deleted_events > 0 then
    update rooms set archived_at = coalesce(archived_at, now()) where id = p_room_id;
    return jsonb_build_object('result', 'archived', 'name', v_name,
      'past_events', v_past_events + v_deleted_events, 'past_reservations', v_past_reservations);
  end if;
  delete from rooms where id = p_room_id;
  return jsonb_build_object('result', 'deleted', 'name', v_name, 'past_events', 0, 'past_reservations', 0);
end;
$$;

-- An archived hall takes no new event or booking: a hall added to an event,
-- and a reservation made, moved or reopened there, is refused.
create or replace function public.refuse_archived_room()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
begin
  if tg_table_name = 'reservations' then
    if new.status not in ('reserved', 'seated') then
      return new;
    end if;
    if tg_op = 'UPDATE' and new.room_id = old.room_id and old.status in ('reserved', 'seated') then
      return new;
    end if;
  end if;
  select name into v_name from rooms where id = new.room_id and archived_at is not null;
  if found then
    raise exception using errcode = 'P0001',
      message = format('Салата „%s“ е архивирана — изберете друга сала.', v_name);
  end if;
  return new;
end;
$$;
revoke all on function public.refuse_archived_room() from public, anon, authenticated;

drop trigger if exists event_rooms_refuse_archived on public.event_rooms;
create trigger event_rooms_refuse_archived
  before insert on public.event_rooms
  for each row execute function public.refuse_archived_room();

drop trigger if exists reservations_refuse_archived on public.reservations;
create trigger reservations_refuse_archived
  before insert or update of room_id, status on public.reservations
  for each row execute function public.refuse_archived_room();

-- 4. Tables with booking history: archive ---------------------------------------------

-- Removes floor-plan elements of one hall: a table any reservation ever
-- held (past or cancelled included) is archived, the rest are deleted.
create or replace function public.retire_room_elements(p_element_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(cardinality(p_element_ids), 0) = 0 then
    return;
  end if;
  update room_layout_elements e set archived_at = now()
  where e.id = any(p_element_ids) and e.archived_at is null
    and exists (select 1 from reservation_tables rt where rt.layout_element_id = e.id);
  delete from room_layout_elements e
  where e.id = any(p_element_ids)
    and not exists (select 1 from reservation_tables rt where rt.layout_element_id = e.id);
end;
$$;
revoke all on function public.retire_room_elements(uuid[]) from public, anon, authenticated;
grant execute on function public.retire_room_elements(uuid[]) to service_role;

-- DELETE /api/venue/rooms/[id]/elements/[elementId] (0189 body): a table
-- with booking history is archived ('archived': true) instead.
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
  v_archived boolean;
begin
  select e.* into v_el from room_layout_elements e join rooms r on r.id = e.room_id
  where e.id = p_element_id and r.venue_id = p_venue_id and e.archived_at is null;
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
    where room_id = v_el.room_id and element_type = 'table' and table_role = 'guest' and archived_at is null
  ) n where n.id = p_element_id;

  v_archived := exists (select 1 from reservation_tables where layout_element_id = p_element_id);
  perform public.retire_room_elements(array[p_element_id]);
  return jsonb_build_object('room_id', v_el.room_id, 'element_type', v_el.element_type,
    'table_role', v_el.table_role, 'table_number', v_number, 'archived', v_archived);
end;
$$;

-- Undo/redo (0189 body): elements the snapshot no longer has are retired
-- (a table with booking history is archived, not deleted); an archived
-- element the snapshot has comes back on the plan.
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
    and e.archived_at is null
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
  perform public.retire_room_elements(v_removed);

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
    created_at = excluded.created_at,
    archived_at = null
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

-- "Вчитај план" (0189 body): the current tables are retired (archived when
-- they have booking history) instead of deleted.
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

  select array_agg(id) into v_current from room_layout_elements where room_id = p_room_id and archived_at is null;
  v_use := public.room_elements_in_use(v_current);
  if v_use = 'reservations' then
    return jsonb_build_object('refused', 'Постојат резервации за моментално поставените маси. Откажете ги или преместете ги пред да вчитате друг план.');
  elsif v_use = 'seating' then
    return jsonb_build_object('refused', 'На моментално поставените маси има седнати гости за претстоен настан. Преместете ги пред да вчитате друг план.');
  end if;

  delete from room_fixed_elements where room_id = p_room_id;
  perform public.retire_room_elements(v_current);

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

-- An archived table takes no new booking: claiming it, or reopening a
-- cancelled/completed booking that held it, is refused.
create or replace function public.reservation_tables_refuse_archived()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from room_layout_elements where id = new.layout_element_id and archived_at is not null)
     and exists (select 1 from reservations where id = new.reservation_id and status in ('reserved', 'seated')) then
    raise exception using errcode = 'P0001', message = 'Масата повеќе не е во планот на салата — изберете друга.';
  end if;
  return new;
end;
$$;
revoke all on function public.reservation_tables_refuse_archived() from public, anon, authenticated;

drop trigger if exists reservation_tables_refuse_archived on public.reservation_tables;
create trigger reservation_tables_refuse_archived
  before insert on public.reservation_tables
  for each row execute function public.reservation_tables_refuse_archived();

create or replace function public.reservations_refuse_archived_tables()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status in ('reserved', 'seated') and old.status not in ('reserved', 'seated')
     and exists (
       select 1 from reservation_tables rt join room_layout_elements e on e.id = rt.layout_element_id
       where rt.reservation_id = new.id and e.archived_at is not null
     ) then
    raise exception using errcode = 'P0001', message = 'Масата повеќе не е во планот на салата — изберете друга.';
  end if;
  return new;
end;
$$;
revoke all on function public.reservations_refuse_archived_tables() from public, anon, authenticated;

drop trigger if exists reservations_refuse_archived_tables on public.reservations;
create trigger reservations_refuse_archived_tables
  before update of status on public.reservations
  for each row execute function public.reservations_refuse_archived_tables();

-- "Маса N" in the taken-tables message counts only tables on the plan (0186 body).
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
    where e.element_type = 'table' and e.table_role = 'guest' and e.archived_at is null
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

-- create_event_full (0141 body): an event's seating baseline copies only the
-- tables on the plan, not archived ones.
create or replace function public.create_event_full(p_venue_id uuid, p_couple_names text, p_event_date date, p_start_time time without time zone, p_end_time time without time zone, p_event_type text, p_status text, p_guest_count_estimate integer, p_room_ids uuid[], p_contact_email text, p_contact_email_2 text, p_contact_phone text, p_total_price numeric, p_deposit_paid numeric, p_username text, p_password text, p_menu_template_ids uuid[], p_manager_name text DEFAULT NULL::text, p_seating_mode text DEFAULT 'full'::text, p_room_layouts jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_event_id uuid;
begin
  if p_seating_mode not in ('full', 'mini') then
    raise exception 'Invalid seating_mode: %', p_seating_mode using errcode = '22023';
  end if;
  if p_seating_mode = 'mini' and coalesce(array_length(p_room_ids, 1), 0) <> 1 then
    raise exception 'A mini-event claims exactly one room.' using errcode = '22023';
  end if;
  if p_seating_mode = 'mini' and p_start_time is null then
    raise exception 'A mini-event needs a start time.' using errcode = '22023';
  end if;
  if p_room_layouts is not null and exists (
    select 1 from unnest(p_room_ids) as r(id) where not (p_room_layouts ? r.id::text)
  ) then
    raise exception 'p_room_layouts is missing an entry for one or more selected rooms.' using errcode = '22023';
  end if;

  perform set_config('app.manager_name', p_manager_name, true);

  insert into events (
    venue_id, couple_names, event_date, start_time, end_time, event_type, status,
    guest_count_estimate, total_price, deposit_paid,
    contact_email, contact_email_2, contact_phone, seating_mode
  ) values (
    p_venue_id, p_couple_names, p_event_date, p_start_time, p_end_time, p_event_type, p_status,
    p_guest_count_estimate, p_total_price, p_deposit_paid,
    p_contact_email, p_contact_email_2, p_contact_phone, p_seating_mode
  )
  returning id into v_event_id;

  if p_room_ids is not null and array_length(p_room_ids, 1) > 0 then
    insert into event_rooms (event_id, room_id)
    select v_event_id, r from unnest(p_room_ids) as r;

    if p_seating_mode = 'full' then
      if p_room_layouts is not null then
        insert into event_layout_elements (
          id, event_id, room_id, element_type, table_type_id, x_cm, y_cm, width_cm, length_cm,
          rotation_deg, label, group_id, table_role, shape, created_at
        )
        select
          gen_random_uuid(), v_event_id, r.id,
          elem->>'element_type', (elem->>'table_type_id')::uuid,
          (elem->>'x_cm')::numeric, (elem->>'y_cm')::numeric, (elem->>'width_cm')::numeric, (elem->>'length_cm')::numeric,
          coalesce((elem->>'rotation_deg')::numeric, 0), elem->>'label', (elem->>'group_id')::uuid,
          coalesce(elem->>'table_role', 'guest'), elem->>'shape',
          now() + (idx * interval '1 millisecond')
        from unnest(p_room_ids) as r(id)
        cross join lateral jsonb_array_elements(p_room_layouts -> r.id::text) with ordinality as e(elem, idx);

        update event_rooms set layout_initialized_at = now() where event_id = v_event_id;

        update events set seating_baseline = (
          select coalesce(jsonb_object_agg(r.id, coalesce(els.elements, '[]'::jsonb)), '{}'::jsonb)
          from unnest(p_room_ids) as r(id)
          left join lateral (
            select jsonb_agg(jsonb_build_object(
              'id', ele.id, 'element_type', ele.element_type, 'table_type_id', ele.table_type_id,
              'x_cm', ele.x_cm, 'y_cm', ele.y_cm, 'width_cm', ele.width_cm, 'length_cm', ele.length_cm,
              'rotation_deg', ele.rotation_deg, 'label', ele.label, 'group_id', ele.group_id, 'table_role', ele.table_role, 'shape', ele.shape
            )) as elements
            from event_layout_elements ele where ele.event_id = v_event_id and ele.room_id = r.id
          ) els on true
        ) where id = v_event_id;
      else
        update events set seating_baseline = (
          select coalesce(jsonb_object_agg(r.id, coalesce(els.elements, '[]'::jsonb)), '{}'::jsonb)
          from unnest(p_room_ids) as r(id)
          left join lateral (
            select jsonb_agg(jsonb_build_object(
              'id', rle.id, 'element_type', rle.element_type, 'table_type_id', rle.table_type_id,
              'x_cm', rle.x_cm, 'y_cm', rle.y_cm, 'width_cm', rle.width_cm, 'length_cm', rle.length_cm,
              'rotation_deg', rle.rotation_deg, 'label', rle.label, 'group_id', rle.group_id, 'table_role', rle.table_role, 'shape', rle.shape
            )) as elements
            from room_layout_elements rle where rle.room_id = r.id and rle.archived_at is null
          ) els on true
        ) where id = v_event_id;
      end if;
    elsif p_seating_mode = 'mini' then
      insert into reservations (venue_id, room_id, event_id, guest_name, phone, date, start_time, end_time, party_size, status)
      values (p_venue_id, p_room_ids[1], v_event_id, p_couple_names, p_contact_phone, p_event_date, p_start_time, p_end_time, greatest(coalesce(p_guest_count_estimate, 1), 1), 'reserved');
    end if;
  end if;

  if p_menu_template_ids is not null and array_length(p_menu_template_ids, 1) > 0 then
    insert into event_menu_templates (event_id, menu_template_id)
    select v_event_id, m from (select distinct unnest(p_menu_template_ids) as m) as d;
  end if;

  -- Raises on its own (short password, etc.); that aborts this whole
  -- function, which rolls back the event, rooms, reservation and menu
  -- inserts too.
  perform public.create_event_credentials(v_event_id, p_username, p_password);

  return v_event_id;
end;
$function$;


-- replace_menu_template_items (0118 body): with the service role, RLS no
-- longer keeps another venue's dish out of a package, so the function does.
create or replace function public.replace_menu_template_items(p_template_id uuid, p_item_ids uuid[])
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid;
  v_menu_name text;
  v_venue_id uuid;
  v_old uuid[];
  v_new uuid[];
begin
  select event_id, name, venue_id into v_event_id, v_menu_name, v_venue_id from menu_templates where id = p_template_id;
  if exists (
    select 1 from unnest(coalesce(p_item_ids, '{}'::uuid[])) as ids(item_id)
    left join menu_items mi on mi.id = ids.item_id
    where mi.id is null or mi.venue_id is distinct from v_venue_id
  ) then
    raise exception using errcode = 'P0001', message = 'Едно или повеќе јадења не се од овој локал.';
  end if;
  if v_event_id is not null then
    select coalesce(array_agg(menu_item_id order by menu_item_id), '{}') into v_old
    from menu_template_items where menu_template_id = p_template_id;
  end if;

  delete from menu_template_items where menu_template_id = p_template_id;
  insert into menu_template_items (menu_template_id, menu_item_id)
  select p_template_id, item_id
  from unnest(coalesce(p_item_ids, '{}'::uuid[])) as ids(item_id)
  group by item_id;

  if v_event_id is not null then
    select coalesce(array_agg(menu_item_id order by menu_item_id), '{}') into v_new
    from menu_template_items where menu_template_id = p_template_id;
    if v_old <> v_new then
      perform record_event_change(v_event_id, 'menus', 'dishes',
        jsonb_build_object('menu', v_menu_name, 'dishes',
          (select coalesce(jsonb_agg(name order by name), '[]'::jsonb) from menu_items where id = any(v_old))),
        jsonb_build_object('menu', v_menu_name, 'dishes',
          (select coalesce(jsonb_agg(name order by name), '[]'::jsonb) from menu_items where id = any(v_new))));
    end if;
  end if;
end;
$$;
