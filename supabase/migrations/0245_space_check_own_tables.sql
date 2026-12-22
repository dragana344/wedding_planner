-- 0245: the space check answers about the venue's own tables only.
--
-- venue_space_check (0186) refuses another venue's halls, but passed the table
-- ids on unchecked, and space_conflict looked them up in every venue: staff
-- who knew the id of another venue's table could ask when it is taken. The
-- halls' two questions already carry the venue; now the tables' one does too.
-- Only venue_space_check passes tables, so the triggers are unchanged.
-- One line is new: `and res.venue_id = p_venue_id`.
-- tests/supabase/rls_isolation.test.ts covers every function staff may call.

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
      and res.venue_id = p_venue_id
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
