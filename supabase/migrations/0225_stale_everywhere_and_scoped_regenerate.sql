-- 0225: client decisions after the two-organizers work.
--
-- 1. Regenerating the SHARED couple password ends only the shared login's
--    sessions (organizer_id is null). The organizers' passwords did not
--    change, so they stay signed in. (Body otherwise as 0133.)
--
-- 2. "Someone else changed this" protection (0202) for the remaining things
--    two organizers can edit at once: a checklist item and its subtasks, a
--    budget payment, a saved location, and the couple's contact details and
--    guest-count estimate (two stamps on the event). updated_at is a version
--    stamp, nobody's data. The seating plan already has its own revision
--    (events.seating_rev); the reminder is another change's (0223).

begin;

create or replace function public.regenerate_event_password(p_event_id uuid, p_password text, p_manager_name text default null)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.role() <> 'service_role' and not exists (
    select 1 from events where id = p_event_id and is_venue_staff_for(venue_id)
  ) then
    raise exception 'Not authorized to change credentials for this event.';
  end if;
  if char_length(coalesce(p_password, '')) < 10 then
    raise exception 'Лозинката мора да има најмалку 10 знаци.' using errcode = '22023';
  end if;
  perform set_config('app.manager_name', p_manager_name, true);
  update event_credentials
    set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
    where event_id = p_event_id;
  -- Only the shared login's own sessions: organizers keep theirs.
  delete from couple_sessions where event_id = p_event_id and organizer_id is null;
end;
$$;
revoke all on function public.regenerate_event_password(uuid, text, text) from public, anon, authenticated;
grant execute on function public.regenerate_event_password(uuid, text, text) to service_role;

alter table public.event_checklist_items add column updated_at timestamptz not null default now();
alter table public.event_checklist_subtasks add column updated_at timestamptz not null default now();
alter table public.event_budget_payments add column updated_at timestamptz not null default now();
alter table public.event_locations add column updated_at timestamptz not null default now();

-- Ticking a task done is not an edit of the task: an open title form stays valid.
create trigger event_checklist_items_touch_updated_at
  before update on public.event_checklist_items
  for each row execute function public.touch_updated_at('is_done');
create trigger event_checklist_subtasks_touch_updated_at
  before update on public.event_checklist_subtasks
  for each row execute function public.touch_updated_at('is_done');
create trigger event_budget_payments_touch_updated_at
  before update on public.event_budget_payments
  for each row execute function public.touch_updated_at();
-- sort_order: reordering renumbers neighbours.
create trigger event_locations_touch_updated_at
  before update on public.event_locations
  for each row execute function public.touch_updated_at('sort_order');

-- The event's contact details and guest-count estimate are separate things that
-- the couple, the other organizer and the venue can all change.
alter table public.events
  add column contact_updated_at timestamptz not null default now(),
  add column guest_count_updated_at timestamptz not null default now();

create or replace function public.events_touch_couple_stamps()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.contact_email is distinct from old.contact_email
     or new.contact_email_2 is distinct from old.contact_email_2
     or new.contact_phone is distinct from old.contact_phone then
    new.contact_updated_at := clock_timestamp();
  end if;
  if new.guest_count_estimate is distinct from old.guest_count_estimate then
    new.guest_count_updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function public.events_touch_couple_stamps() from public, anon, authenticated;

create trigger events_touch_couple_stamps
  before update on public.events
  for each row execute function public.events_touch_couple_stamps();

commit;
