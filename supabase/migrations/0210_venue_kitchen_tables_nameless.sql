-- 0210: the venue (restaurant) never sees who the guests are.
--
-- What the venue's staff may know about an event's guests: how many people
-- come, how many of each menu, and — per table — which seat gets which menu
-- (plus an allergy remark per party). Never a name, phone, e-mail or comment.
-- Until now staff could still load names through five doors; all are closed:
--
--   1. event_seat_list           (0071)  display_name + guest_id
--   2. event_seat_assignments    (0070)  direct SELECT of guest_name/guest_id
--   3. event_seat_guest_flags    (0181)  full_name
--   4. event_menu_submissions    (0119)  allergy_notes jsonb ({guestName, text})
--   5. events.layout_history / seating_history (0072/0136) snapshots carrying
--      each seat's guest_name
--
-- The couple's side reads the same functions with the service role and keeps
-- the full names: every function below branches on auth.role().
--
-- Data decision: existing event_menu_submissions.allergy_notes rows are NOT
-- scrubbed. They are the couple's own record of what they sent (the couple's
-- notifications and the owner-only privacy export read them); the leak was
-- the venue's ability to read them, which the column privilege now removes.
--
-- New: event_kitchen_seats() (per occupied seat: its menu answer, no
-- identity) and event_layout_history_state() (undo/redo availability, so the
-- staff editor no longer needs to read the history jsonb).

begin;

-- 1. event_seat_list: staff see occupied seats as "Зафатено", without ids.
create or replace function public.event_seat_list(p_event_id uuid, p_room_id uuid)
returns table (element_id uuid, seat_number integer, guest_id uuid, display_name text)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform assert_event_seating_reader(p_event_id);
  if coalesce(auth.role(), '') = 'service_role' then
    return query
      select s.layout_element_id, s.seat_number, s.guest_id, coalesce(g.full_name, s.guest_name)
      from event_seat_assignments s
      left join event_guests g on g.id = s.guest_id
      where s.event_id = p_event_id and s.room_id = p_room_id
      order by s.layout_element_id, s.seat_number;
  else
    return query
      select s.layout_element_id, s.seat_number, null::uuid, 'Зафатено'::text
      from event_seat_assignments s
      where s.event_id = p_event_id and s.room_id = p_room_id
      order by s.layout_element_id, s.seat_number;
  end if;
end;
$$;

-- 3. event_seat_guest_flags: only the server (couple side) gets rows.
create or replace function public.event_seat_guest_flags(p_event_id uuid)
returns table (guest_id uuid, full_name text, rsvp_status text, party_size integer, seats_taken integer)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform assert_event_seating_reader(p_event_id);
  if coalesce(auth.role(), '') <> 'service_role' then
    return;
  end if;
  return query
    select g.id, g.full_name, g.rsvp_status, g.party_size, count(*)::int
    from event_seat_assignments s
    join event_guests g on g.id = s.guest_id
    where s.event_id = p_event_id
    group by g.id, g.full_name, g.rsvp_status, g.party_size;
end;
$$;

-- 2. event_seat_assignments: staff keep the row (RLS, 0105) but not who sits there.
revoke select on public.event_seat_assignments from authenticated;
grant select (id, event_id, room_id, layout_element_id, seat_number, updated_at)
  on public.event_seat_assignments to authenticated;

-- 4. event_menu_submissions: every column but the named allergy notes.
revoke select on public.event_menu_submissions from authenticated;
grant select (
  id, event_id, sent_at, sent_by, counts, menu_titles, total, seen_at, seen_by, source,
  unanswered, allergy_summary, no_meal_count, estimated_counts, estimated_total,
  allergy_key, estimated_people
) on public.event_menu_submissions to authenticated;

-- 5. events: the undo/redo snapshots (seat names inside) are no longer staff-readable.
--    Same list as 0180 minus seating_history and layout_history. (Run server-side
--    with the service role, or through event_layout_history_state() below.)
revoke select on public.events from authenticated;
grant select (
  id, venue_id, couple_names, event_date, guest_count_estimate, created_at,
  layout_undo_snapshot, start_time, end_time, status, event_type, event_type_label,
  seating_draft, seating_draft_undo, seating_confirmed_at, checklist_seeded_at, personal_data_erased_at,
  seating_rev,
  seating_mode, seating_baseline, seating_self_edit_enabled,
  rsvp_deadline
) on public.events to authenticated;

-- Undo/redo availability of one room's staff layout history, without the snapshots.
create function public.event_layout_history_state(p_event_id uuid, p_room_id uuid)
returns table (can_undo boolean, can_redo boolean)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform assert_event_seating_reader(p_event_id);
  return query
    select
      coalesce(jsonb_typeof(e.layout_history -> p_room_id::text -> 'past') = 'array'
               and jsonb_array_length(e.layout_history -> p_room_id::text -> 'past') > 0, false),
      coalesce(jsonb_typeof(e.layout_history -> p_room_id::text -> 'future') = 'array'
               and jsonb_array_length(e.layout_history -> p_room_id::text -> 'future') > 0, false)
    from events e
    where e.id = p_event_id;
end;
$$;
revoke all on function public.event_layout_history_state(uuid, uuid) from public, anon, authenticated;
grant execute on function public.event_layout_history_state(uuid, uuid) to authenticated, service_role;

-- 6. The kitchen's view: one row per occupied seat, never an identity.
--
-- Menus are chosen per party (event_guest_menu_counts + event_guests.no_meal_count);
-- a party of several people holds several seats with the same guest_id and one
-- seat row is one person. So a seat's menu is only stated when the whole party
-- eats the same thing:
--   manual      free-text seat (no guest): nothing known
--   declined    the guest declined
--   no_choice   not confirmed yet, or confirmed without a menu choice
--   menu        confirmed, the whole party eats one menu (menu_template_id/menu_name)
--   no_meal     confirmed, the whole party is "без оброк"
--   mixed       confirmed, several menus: party_menus lists them; party_group
--               (dense number, valid inside this call only) groups the party's
--               seats without saying who they are
-- allergy_note: the confirmed guest's allergy text, on one seat of the party only.
create function public.event_kitchen_seats(p_event_id uuid)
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
  parts as (
    -- one row per component of a confirmed guest's party
    select c.guest_id as p_guest, c.menu_template_id as p_menu, c.count as p_count, false as p_nomeal
    from event_guest_menu_counts c
    join event_guests g on g.id = c.guest_id
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed' and c.count > 0
    union all
    select g.id, null::uuid, g.no_meal_count, true
    from event_guests g
    where g.event_id = p_event_id and g.rsvp_status = 'confirmed' and g.no_meal_count > 0
  ),
  summary as (
    select p.p_guest,
           count(*) as n_parts,
           (array_agg(p.p_menu))[1] as only_menu,
           bool_and(p.p_nomeal) as only_nomeal,
           jsonb_agg(
             jsonb_build_object('menu_name', mt.name, 'count', p.p_count, 'no_meal', p.p_nomeal)
             order by p.p_nomeal, mt.name, p.p_menu
           ) as menus
    from parts p
    left join menu_templates mt on mt.id = p.p_menu
    group by p.p_guest
  ),
  groups as (
    select x.p_guest, (dense_rank() over (order by x.p_guest))::int as grp
    from summary x
    where x.n_parts > 1
  )
  select
    s.s_room,
    s.s_el,
    s.s_seat,
    case
      when s.s_guest is null or g.id is null then 'manual'
      when g.rsvp_status = 'declined' then 'declined'
      when g.rsvp_status <> 'confirmed' then 'no_choice'
      when sm.p_guest is null then 'no_choice'
      when sm.n_parts > 1 then 'mixed'
      when sm.only_nomeal then 'no_meal'
      else 'menu'
    end,
    case when g.rsvp_status = 'confirmed' and sm.n_parts = 1 and not sm.only_nomeal then sm.only_menu end,
    case when g.rsvp_status = 'confirmed' and sm.n_parts = 1 and not sm.only_nomeal then mt1.name end,
    case when g.rsvp_status = 'confirmed' and sm.n_parts > 1 then gr.grp end,
    case when g.rsvp_status = 'confirmed' and sm.n_parts > 1 then sm.menus end,
    case when g.rsvp_status = 'confirmed' and s.nth = 1 then nullif(btrim(g.allergies), '') end
  from seats s
  left join event_guests g on g.id = s.s_guest and g.event_id = p_event_id
  left join summary sm on sm.p_guest = g.id
  left join groups gr on gr.p_guest = g.id
  left join menu_templates mt1 on mt1.id = sm.only_menu
  order by s.s_room, s.s_el, s.s_seat;
end;
$$;
revoke all on function public.event_kitchen_seats(uuid) from public, anon;
grant execute on function public.event_kitchen_seats(uuid) to authenticated, service_role;

commit;
