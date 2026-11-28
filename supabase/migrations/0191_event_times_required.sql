-- 0191: an event has a start and an end time.
--
-- Until now an event saved without an end time held its hall until midnight
-- (event_span, 0186) and counted as ended at the end of that day (0187).
-- The venue now gives both times:
--
--   * create_event_full (0190 body) refuses a missing start or end time;
--   * update_event_full (0189 body) refuses them when the save changes the
--     event's date, start, end or halls.
--
-- No NOT NULL constraint: older events without the times exist and stay
-- editable for everything else (name, status, guests, menus); event_span
-- keeps its "until the end of that day" reading for them. The refusal is
-- SQLSTATE 22023 with hint 'space_conflict', so the app shows the message
-- as is (same channel as the mini event messages in 0189).

begin;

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
  -- 0191: an event has a start and an end, so its hall is taken for exactly
  -- those hours (0186) and "ended" (0187) is its real end.
  if p_start_time is null then
    raise exception using errcode = '22023', message = 'Внесете почеток на настанот.', hint = 'space_conflict';
  end if;
  if p_end_time is null then
    raise exception using errcode = '22023', message = 'Внесете крај на настанот.', hint = 'space_conflict';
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
  -- 0191: a new date, new hours or other halls need both times. An older
  -- event without them stays editable for everything else.
  if v_ev.event_date is distinct from p_event_date
    or v_ev.start_time is distinct from p_start_time
    or v_ev.end_time is distinct from p_end_time
    or exists (
      select 1 from event_rooms er
      where er.event_id = p_event_id and not (er.room_id = any(coalesce(p_room_ids, array[]::uuid[])))
    )
    or exists (
      select 1 from unnest(coalesce(p_room_ids, array[]::uuid[])) as r
      where not exists (select 1 from event_rooms er where er.event_id = p_event_id and er.room_id = r)
    )
  then
    if p_start_time is null then
      raise exception using errcode = '22023', message = 'Внесете почеток на настанот.', hint = 'space_conflict';
    end if;
    if p_end_time is null then
      raise exception using errcode = '22023', message = 'Внесете крај на настанот.', hint = 'space_conflict';
    end if;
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

commit;
