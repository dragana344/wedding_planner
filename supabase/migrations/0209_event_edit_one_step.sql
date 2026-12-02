-- 0209: the venue's event edit is one transaction, and an event moved later
-- has its left-alone RSVP deadline reset whoever moves it.
--
-- 1. events_rsvp_deadline_follows_date: the 0184 rule ("moved later with its
--    own deadline left as it was, and that deadline now falls before the new
--    date's default: back to the default") as a trigger, so it holds for the
--    venue's edit and the admin's edit (lib/admin/event-actions-core.ts,
--    which never applied it) alike. The same rule, for the form's preview
--    before saving, is rsvpDeadlineResets in lib/rsvp-deadline.ts: the two
--    must change together.
-- 2. update_event_with_details: update_event_full (0191) plus the columns
--    lib/venue/events.ts updateEvent wrote in a second, separate update
--    (seating_self_edit_enabled, event_type_label, rsvp_deadline). One
--    function, one transaction: a failure in either part leaves the event as
--    it was. A deadline is written only when the save changes it (equal to
--    the stored one means "left alone", so the trigger's reset stands).

create function public.events_rsvp_deadline_follows_date()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_days int;
begin
  if old.rsvp_deadline is not null
     and new.event_date > old.event_date
     and new.rsvp_deadline is not distinct from old.rsvp_deadline then
    select greatest(0, rsvp_deadline_days) into v_days from venues where id = new.venue_id;
    if old.rsvp_deadline < new.event_date - coalesce(v_days, 15) then
      new.rsvp_deadline := null;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.events_rsvp_deadline_follows_date() from public, anon, authenticated;

create trigger events_rsvp_deadline_follows_date
  before update of event_date on public.events
  for each row
  when (old.event_date is distinct from new.event_date)
  execute function public.events_rsvp_deadline_follows_date();

create function public.update_event_with_details(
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
  p_table_ids uuid[],
  p_seating_self_edit_enabled boolean,
  p_event_type_label text,
  p_set_rsvp_deadline boolean,
  p_rsvp_deadline date
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_old_deadline date;
  v_found boolean;
  v_deadline date;
begin
  select rsvp_deadline into v_old_deadline from events where id = p_event_id and venue_id = p_venue_id for update;
  v_found := update_event_full(
    p_event_id, p_venue_id, p_couple_names, p_event_date, p_start_time, p_end_time, p_event_type, p_status,
    p_guest_count_estimate, p_room_ids, p_added_menu_ids, p_removed_menu_ids, p_table_ids
  );
  if not coalesce(v_found, false) then
    return jsonb_build_object('found', false);
  end if;
  update events
  set seating_self_edit_enabled = p_seating_self_edit_enabled,
      event_type_label = p_event_type_label,
      rsvp_deadline = case
        when p_set_rsvp_deadline and p_rsvp_deadline is distinct from v_old_deadline then p_rsvp_deadline
        else rsvp_deadline
      end
  where id = p_event_id and venue_id = p_venue_id
  returning rsvp_deadline into v_deadline;
  return jsonb_build_object('found', true, 'rsvp_deadline', v_deadline, 'old_rsvp_deadline', v_old_deadline);
end;
$$;
revoke all on function public.update_event_with_details(uuid, uuid, text, date, time, time, text, text, int, uuid[], uuid[], uuid[], uuid[], boolean, text, boolean, date) from public, anon, authenticated;
grant execute on function public.update_event_with_details(uuid, uuid, text, date, time, time, text, text, int, uuid[], uuid[], uuid[], uuid[], boolean, text, boolean, date) to service_role;
