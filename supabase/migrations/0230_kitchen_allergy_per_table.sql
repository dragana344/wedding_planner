-- 0230: an invitation that sits at two tables showed its allergy at only one
-- of them (the first seat by id order), so the kitchen could miss the other.
-- The allergy note of a confirmed guest now comes once per table they have a
-- seat at. Everything else in event_kitchen_seats is 0213 unchanged.
-- The event's totals (event_kitchen_allergies) still count each invitation once.

begin;

create or replace function public.event_kitchen_seats(p_event_id uuid)
returns table (
  room_id uuid,
  element_id uuid,
  seat_number integer,
  status text,
  menu_template_id uuid,
  menu_name text,
  party_group integer,
  party_menus jsonb,
  allergy_note text
)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
begin
  perform assert_event_seating_reader(p_event_id);
  return query
  with seats as (
    select s.room_id as s_room, s.layout_element_id as s_el, s.seat_number as s_seat, s.guest_id as s_guest,
           row_number() over (partition by s.guest_id order by s.room_id, s.layout_element_id, s.seat_number) as nth,
           row_number() over (partition by s.guest_id, s.room_id, s.layout_element_id order by s.seat_number) as nth_table
    from event_seat_assignments s
    where s.event_id = p_event_id
  ),
  ev_menus as (
    select emt.menu_template_id as m_id from event_menu_templates emt where emt.event_id = p_event_id
  ),
  n_menus as (
    select count(*)::int as n from ev_menus
  ),
  parts as (
    -- 2+ menus: the guest's own counts (a count for a menu no longer on the event is kept, flagged unlinked)
    select c.guest_id as p_guest, c.menu_template_id as p_menu, c.count as p_count, false as p_nomeal,
           exists (select 1 from ev_menus em where em.m_id = c.menu_template_id) as p_linked
    from event_guest_menu_counts c
    join event_guests g on g.id = c.guest_id
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed' and c.count > 0
      and (select n from n_menus) >= 2
    union all
    -- exactly one menu: no counts are stored; the whole party minus the no-meal children eats it
    select g.id, (select m_id from ev_menus limit 1), g.party_size - least(g.no_meal_count, g.party_size), false, true
    from event_guests g
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed'
      and (select n from n_menus) = 1
      and g.party_size - least(g.no_meal_count, g.party_size) > 0
    union all
    -- no-meal children (only when the event has a menu at all)
    select g.id, null::uuid,
           case when (select n from n_menus) = 1 then least(g.no_meal_count, g.party_size) else g.no_meal_count end,
           true, true
    from event_guests g
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed' and g.no_meal_count > 0
      and (select n from n_menus) >= 1
  ),
  summary as (
    select p.p_guest,
           count(*) as n_parts,
           (array_agg(p.p_menu))[1] as only_menu,
           bool_and(p.p_nomeal) as only_nomeal,
           (bool_and(p.p_linked) and sum(p.p_count) = max(g.party_size)) as fits,
           jsonb_agg(
             jsonb_build_object('menu_template_id', p.p_menu, 'menu_name', mt.name, 'count', p.p_count, 'no_meal', p.p_nomeal)
             order by p.p_nomeal, mt.name, p.p_menu
           ) as menus
    from parts p
    join event_guests g on g.id = p.p_guest
    left join menu_templates mt on mt.id = p.p_menu
    group by p.p_guest
  ),
  groups as (
    select x.p_guest, (dense_rank() over (order by x.p_guest))::int as grp
    from summary x
    where x.n_parts > 1 and x.fits
  )
  select
    s.s_room,
    s.s_el,
    s.s_seat,
    case
      when s.s_guest is null or g.id is null then 'manual'
      -- 0213: a declined guest reads as 'no_choice' too (the venue sees only a count of seats without a menu)
      when g.rsvp_status <> 'confirmed' then 'no_choice'
      when sm.p_guest is null or not sm.fits then 'no_choice'
      when sm.n_parts > 1 then 'mixed'
      when sm.only_nomeal then 'no_meal'
      else 'menu'
    end,
    case when g.rsvp_status = 'confirmed' and sm.fits and sm.n_parts = 1 and not sm.only_nomeal then sm.only_menu end,
    case when g.rsvp_status = 'confirmed' and sm.fits and sm.n_parts = 1 and not sm.only_nomeal then mt1.name end,
    case when g.rsvp_status = 'confirmed' and sm.fits and sm.n_parts > 1 then gr.grp end,
    case when g.rsvp_status = 'confirmed' and sm.fits and sm.n_parts > 1 then sm.menus end,
    case when g.rsvp_status = 'confirmed' and s.nth_table = 1 then nullif(btrim(g.allergies), '') end
  from seats s
  left join event_guests g on g.id = s.s_guest and g.event_id = p_event_id
  left join summary sm on sm.p_guest = g.id
  left join groups gr on gr.p_guest = g.id
  left join menu_templates mt1 on mt1.id = sm.only_menu
  order by s.s_room, s.s_el, s.s_seat;
end;
$$;

commit;
