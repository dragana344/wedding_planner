-- 0188 (decision 6): who did it and what changed.
--
-- 1. audit_log.staff_name: the typed name of the staff member who did an
--    action on the shared venue login without a manager login ("Вашето
--    име", remembered per device). A manager's actions keep manager_name.
--    actor_name = whichever of the two is set, so Известувања filters by
--    one person, manager or staff. Both are the venue's own people, never a
--    guest, client or couple (those never go in audit_log, 0177).
--    venue_audit_people() lists the names for that filter.
-- 2. Reservation audit rows (0177 bodies): the staff name, a 'changes'
--    list ([{field, before, after}] — status only here) and two new rows:
--    reservation_seated and reservation_created (the booking form's
--    "Келнер" is the staff name). A booking made from the browser without
--    a name is refused (staff only; the service role and the mini event
--    functions don't type one).
-- 3. events.auto_completed_at: the nightly job (0187) completes an event
--    once. A manager who reopens an ended event keeps it reopened.

begin;

-- 1. Staff names ---------------------------------------------------------------

alter table public.audit_log
  add column staff_name text
    constraint audit_log_staff_name_length check (staff_name is null or char_length(staff_name) between 1 and 40),
  add column actor_name text generated always as (coalesce(manager_name, staff_name)) stored;

create index audit_log_venue_actor_idx on public.audit_log (venue_id, actor_name) where actor_name is not null;

-- Everyone named on this venue's audit rows (managers and staff), for the
-- Известувања person filter. Invoker: the audit_log RLS (own venue) applies.
create or replace function public.venue_audit_people(p_venue_id uuid)
returns setof text
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select distinct actor_name from audit_log
  where venue_id = p_venue_id and actor_name is not null
  order by 1
  limit 100
$$;
revoke all on function public.venue_audit_people(uuid) from public, anon;
grant execute on function public.venue_audit_people(uuid) to authenticated, service_role;

-- 2. Reservations ------------------------------------------------------------

create or replace function public.audit_reservation_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_action text;
  v_actor uuid := coalesce(auth.uid(), nullif(current_setting('app.actor_id', true), '')::uuid);
  v_manager text := nullif(current_setting('app.manager_name', true), '');
begin
  v_action := case
    when new.status = 'cancelled' then 'reservation_cancelled'
    when new.status = 'completed' then 'reservation_completed'
    when old.status = 'cancelled' then 'reservation_restored'
    when new.status = 'seated' then 'reservation_seated'
  end;
  if v_action is null then
    return new;
  end if;

  insert into audit_log (actor_type, actor_id, action, venue_id, event_id, target_id, details, manager_name, staff_name)
  values (
    case when v_actor is null then 'system' else 'staff' end, v_actor, v_action, new.venue_id, new.event_id, new.id,
    jsonb_build_object(
      'date', new.date, 'start_time', new.start_time, 'end_time', new.end_time, 'party_size', new.party_size,
      'room_id', new.room_id, 'previous_status', old.status, 'status', new.status,
      'changes', jsonb_build_array(jsonb_build_object('field', 'reservation_status', 'before', old.status, 'after', new.status))
    ),
    v_manager,
    case when v_manager is null then nullif(current_setting('app.staff_name', true), '') end
  );
  return new;
end;
$$;

-- A new ordinary booking. A mini event's reservation is written with its
-- event (create_event_full, a manager action already audited) — not here.
create or replace function public.audit_reservation_created()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into audit_log (actor_type, actor_id, action, venue_id, target_id, details, staff_name)
  values (
    case when auth.uid() is null then 'system' else 'staff' end, auth.uid(), 'reservation_created', new.venue_id, new.id,
    jsonb_build_object(
      'date', new.date, 'start_time', new.start_time, 'end_time', new.end_time, 'party_size', new.party_size,
      'room_id', new.room_id, 'status', new.status
    ),
    nullif(left(btrim(coalesce(new.server_name, '')), 40), '')
  );
  return new;
end;
$$;
revoke all on function public.audit_reservation_created() from public, anon, authenticated;

create trigger reservations_audit_insert
  after insert on public.reservations
  for each row
  when (new.event_id is null)
  execute function public.audit_reservation_created();

-- Staff booking from the browser: the name is required (decision 6), and
-- stored trimmed. 0113 left the column optional for the service role and
-- the DB tests; those still may leave it out.
create or replace function public.reservations_require_staff_name()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.server_name := nullif(btrim(coalesce(new.server_name, '')), '');
  if new.event_id is null and coalesce(auth.role(), '') = 'authenticated'
     and (new.server_name is null or char_length(new.server_name) > 40) then
    raise exception 'Внесете го вашето име (до 40 знаци).' using errcode = '23514', hint = 'staff_name_required';
  end if;
  return new;
end;
$$;
revoke all on function public.reservations_require_staff_name() from public, anon, authenticated;

create trigger reservations_staff_name
  before insert on public.reservations
  for each row
  execute function public.reservations_require_staff_name();

-- 0177 body + p_staff_name (staff without a manager login), and the
-- 'changes' list on event_cancelled.
drop function if exists public.set_reservation_status(uuid, uuid, text, uuid, text);

create or replace function public.set_reservation_status(
  p_reservation_id uuid,
  p_venue_id uuid,
  p_status text,
  p_actor_id uuid default null,
  p_manager_name text default null,
  p_staff_name text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid;
  v_event record;
begin
  if p_status not in ('reserved', 'seated', 'completed', 'cancelled') then
    raise exception 'Invalid reservation status: %', p_status using errcode = '22023';
  end if;
  perform set_config('app.manager_name', coalesce(p_manager_name, ''), true);
  perform set_config('app.staff_name', coalesce(p_staff_name, ''), true);
  perform set_config('app.actor_id', coalesce(p_actor_id::text, ''), true);

  select event_id into v_event_id from reservations where id = p_reservation_id and venue_id = p_venue_id for update;
  if not found then
    return false;
  end if;

  if v_event_id is not null and p_status = 'cancelled' then
    select event_type, event_date, status, total_price, deposit_paid into v_event
    from events where id = v_event_id and venue_id = p_venue_id for update;
    if v_event.status is distinct from 'cancelled' then
      update events set status = 'cancelled' where id = v_event_id and venue_id = p_venue_id;
      insert into audit_log (actor_type, actor_id, action, venue_id, event_id, target_id, details, manager_name, staff_name)
      values (
        case when p_actor_id is null then 'system' else 'staff' end, p_actor_id, 'event_cancelled', p_venue_id, v_event_id, v_event_id,
        jsonb_build_object(
          'event_type', v_event.event_type, 'event_date', v_event.event_date, 'previous_status', v_event.status,
          'total_price', v_event.total_price, 'deposit_paid', v_event.deposit_paid,
          'changes', jsonb_build_array(jsonb_build_object('field', 'status', 'before', v_event.status, 'after', 'cancelled'))
        ),
        p_manager_name,
        case when p_manager_name is null then nullif(p_staff_name, '') end
      );
    end if;
  end if;
  -- For a mini event the 0174 trigger has usually done this already.
  update reservations set status = p_status where id = p_reservation_id and status is distinct from p_status;
  return true;
end;
$$;
revoke all on function public.set_reservation_status(uuid, uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_reservation_status(uuid, uuid, text, uuid, text, text) to service_role;

drop function if exists public.delete_reservation_as_staff(uuid, uuid, uuid, text);

create or replace function public.delete_reservation_as_staff(
  p_reservation_id uuid,
  p_venue_id uuid,
  p_actor_id uuid default null,
  p_manager_name text default null,
  p_staff_name text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row reservations%rowtype;
begin
  delete from reservations
  where id = p_reservation_id and venue_id = p_venue_id and event_id is null and status in ('cancelled', 'completed')
  returning * into v_row;
  if v_row.id is null then
    return false;
  end if;

  insert into audit_log (actor_type, actor_id, action, venue_id, target_id, details, manager_name, staff_name)
  values (
    case when p_actor_id is null then 'system' else 'staff' end, p_actor_id, 'reservation_deleted', p_venue_id, v_row.id,
    jsonb_build_object(
      'date', v_row.date, 'start_time', v_row.start_time, 'end_time', v_row.end_time, 'party_size', v_row.party_size,
      'room_id', v_row.room_id, 'status', v_row.status
    ),
    p_manager_name,
    case when p_manager_name is null then nullif(p_staff_name, '') end
  );
  return true;
end;
$$;
revoke all on function public.delete_reservation_as_staff(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.delete_reservation_as_staff(uuid, uuid, uuid, text, text) to service_role;

-- 3. Complete once -----------------------------------------------------------

alter table public.events add column auto_completed_at timestamptz;

-- Events the job already completed (its audit rows, 0187).
update public.events e
set auto_completed_at = a.occurred_at
from (
  select event_id, min(occurred_at) as occurred_at
  from public.audit_log
  where action = 'event_completed' and event_id is not null
  group by event_id
) a
where a.event_id = e.id and e.auto_completed_at is null;

-- 0187 body; skips an event the job has completed before.
create or replace function public.complete_ended_events(p_now timestamp default null, p_venue_id uuid default null)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamp := coalesce(p_now, now() at time zone 'Europe/Skopje');
  v_count int;
begin
  with due as (
    select id, status as previous_status
    from events
    where status not in ('completed', 'cancelled')
      and auto_completed_at is null
      and (p_venue_id is null or venue_id = p_venue_id)
      and upper(event_span(event_date, start_time, end_time)) <= v_now
    for update skip locked
  ),
  done as (
    update events e set status = 'completed', auto_completed_at = now()
    from due
    where e.id = due.id
    returning e.id, e.venue_id, e.event_date, e.event_type, due.previous_status
  )
  insert into audit_log (actor_type, actor_id, action, venue_id, event_id, target_id, details)
  select 'system', null, 'event_completed', venue_id, id, id,
    jsonb_build_object(
      'event_date', event_date, 'event_type', event_type, 'previous_status', previous_status,
      'changes', jsonb_build_array(jsonb_build_object('field', 'status', 'before', previous_status, 'after', 'completed'))
    )
  from done;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.complete_ended_events(timestamp, uuid) from public, anon, authenticated;
grant execute on function public.complete_ended_events(timestamp, uuid) to service_role;

commit;
