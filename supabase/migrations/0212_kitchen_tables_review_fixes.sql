-- 0212: review fixes for the nameless kitchen view (0210).
--
--  1. event_kitchen_seats: with 0 or 1 menus on the event the app stores NO
--     event_guest_menu_counts rows (lib/couple/guest-menus.ts), so the menu of
--     a confirmed guest has to come from event_menu_templates; with 2+ menus a
--     guest's split only counts when it fits (every counted menu still linked
--     to the event and counts + no-meal = party size), as menuSplitFits does.
--     party_menus elements now also carry menu_template_id.
--  2. event_kitchen_allergies: staff cannot read allergy notes any more, and
--     the per-seat note only covers seated guests. This nameless function lists
--     the allergy text of ALL confirmed guests (grouped, with how many are not
--     seated yet), never an id or name.
--  4. audit_log: the staff policy no longer shows guest-answer rows (their
--     target_id is event_guests.id).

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
           row_number() over (partition by s.guest_id order by s.room_id, s.layout_element_id, s.seat_number) as nth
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
      when g.rsvp_status = 'declined' then 'declined'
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
    case when g.rsvp_status = 'confirmed' and s.nth = 1 then nullif(btrim(g.allergies), '') end
  from seats s
  left join event_guests g on g.id = s.s_guest and g.event_id = p_event_id
  left join summary sm on sm.p_guest = g.id
  left join groups gr on gr.p_guest = g.id
  left join menu_templates mt1 on mt1.id = sm.only_menu
  order by s.s_room, s.s_el, s.s_seat;
end;
$$;

-- Allergy texts of every confirmed guest of the event, nameless: how many
-- guests report each text, and how many of those have no seat yet.
create function public.event_kitchen_allergies(p_event_id uuid)
returns table (allergy_text text, total_count integer, unseated_count integer)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
#variable_conflict use_column
begin
  perform assert_event_seating_reader(p_event_id);
  return query
  with a as (
    select regexp_replace(btrim(g.allergies), '\s+', ' ', 'g') as txt,
           exists (select 1 from event_seat_assignments s where s.event_id = p_event_id and s.guest_id = g.id) as seated
    from event_guests g
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed' and nullif(btrim(g.allergies), '') is not null
  )
  select min(a.txt), count(*)::int, (count(*) filter (where not a.seated))::int
  from a
  group by lower(a.txt)
  order by lower(min(a.txt));
end;
$$;
revoke all on function public.event_kitchen_allergies(uuid) from public, anon;
grant execute on function public.event_kitchen_allergies(uuid) to authenticated, service_role;

-- Guest-answer rows carry event_guests.id as target_id: staff do not read them.
drop policy "venue staff read own audit log" on public.audit_log;
create policy "venue staff read own audit log" on public.audit_log
  for select to authenticated
  using (
    venue_id is not null
    and action not in ('public_rsvp', 'rsvp_answer_resolved', 'couple_rsvp_recorded')
    and public.is_venue_staff_for(venue_id)
  );

commit;
