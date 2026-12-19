-- 0238 (T1.4): guests' answers, reminders and media.
--
-- 1. due_event_reminders / claim_event_reminder: the claim checks, under a
--    lock, what the list read before it: the event still happens, its venue is
--    not blocked and the reminder is still due. A reminder the couple moved
--    after the list was read is not sent early any more.
-- 2. reminder_heads_up_due: a couple whose venue is read-only or blocked is
--    not sent to a page where they can change nothing.
-- 3. event_rsvp_answers.review_reason 'over_invited': a yes for more people
--    than were invited waits for the couple.
-- 4. add_event_photo / add_event_greeting: the album's quota is checked and
--    the row added in one step per event, so uploads confirmed at the same
--    moment cannot pass the limit together.
-- 5. Greetings of an event without an album are purged too: when the couple
--    was warned is kept on the greetings themselves.
-- 6. venue_audit_staff_names: only the names staff typed themselves, for the
--    shared staff login (the managers' names stay with the managers).

begin;

-- 1. Reminders ----------------------------------------------------------------

create or replace function public.due_event_reminders(p_now timestamptz)
returns table(event_id uuid, send_at timestamptz)
language sql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
  select e.id, coalesce(r.send_at, default_reminder_at(e.event_date))
  from events e
  join venues v on v.id = e.venue_id
  left join event_reminders r on r.event_id = e.id
  where e.status <> 'cancelled'
    and e.personal_data_erased_at is null
    and v.restriction <> 'blocked'
    and e.event_date >= (p_now at time zone 'Europe/Skopje')::date
    and (coalesce(r.status, 'scheduled') = 'scheduled' or (r.status = 'sending' and r.updated_at < p_now - interval '30 minutes'))
    and coalesce(r.send_at, default_reminder_at(e.event_date)) <= p_now
    and (r.event_id is not null or default_reminder_at(e.event_date) >= e.created_at);
$$;

create or replace function public.claim_event_reminder(p_event_id uuid, p_now timestamptz)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_event record;
  v_claimed boolean;
begin
  -- A cancellation or a moved date waits for this claim, or is seen by it.
  select e.event_date, e.created_at into v_event
  from events e
  join venues v on v.id = e.venue_id
  where e.id = p_event_id
    and e.status <> 'cancelled'
    and e.personal_data_erased_at is null
    and v.restriction <> 'blocked'
    and e.event_date >= (p_now at time zone 'Europe/Skopje')::date
  for share of e;
  if not found then
    return false;
  end if;

  if default_reminder_at(v_event.event_date) <= p_now and default_reminder_at(v_event.event_date) >= v_event.created_at then
    insert into event_reminders (event_id, send_at, status, updated_at)
    values (p_event_id, default_reminder_at(v_event.event_date), 'sending', p_now)
    on conflict (event_id) do nothing;
    if found then
      return true;
    end if;
  end if;

  update event_reminders
    set status = 'sending', updated_at = p_now
    where event_id = p_event_id
      and send_at <= p_now
      and (status = 'scheduled' or (status = 'sending' and updated_at < p_now - interval '30 minutes'))
    returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;

-- 2. Heads-up -----------------------------------------------------------------

create or replace function public.reminder_heads_up_due(p_now timestamptz)
returns table(event_id uuid, send_at timestamptz)
language sql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
  select e.id, coalesce(r.send_at, default_reminder_at(e.event_date))
  from events e
  join venues v on v.id = e.venue_id
  left join event_reminders r on r.event_id = e.id
  where e.status <> 'cancelled'
    and e.personal_data_erased_at is null
    and v.restriction not in ('read_only', 'blocked')
    and e.event_date >= (p_now at time zone 'Europe/Skopje')::date
    and coalesce(r.status, 'scheduled') = 'scheduled'
    and coalesce(r.send_at, default_reminder_at(e.event_date)) > p_now
    and coalesce(r.send_at, default_reminder_at(e.event_date)) - interval '3 days' <= p_now
    and (r.event_id is not null or default_reminder_at(e.event_date) >= e.created_at)
    and r.confirmed_send_at is distinct from coalesce(r.send_at, default_reminder_at(e.event_date))
    and r.heads_up_emailed_for is distinct from coalesce(r.send_at, default_reminder_at(e.event_date));
$$;

-- 3. Answers over the invited number --------------------------------------------

alter table public.event_rsvp_answers drop constraint event_rsvp_answers_review_reason_check;
alter table public.event_rsvp_answers add constraint event_rsvp_answers_review_reason_check
  check (review_reason in ('guest_limit', 'over_invited'));

-- 4. Album quota ------------------------------------------------------------------

-- Locks the event's media until the transaction ends, then refuses bytes that
-- do not fit. p_limit null: unlimited.
create function public.reserve_event_media(p_event_id uuid, p_bytes bigint, p_limit bigint)
returns void
language plpgsql
set search_path = public, extensions, pg_temp
as $$
declare
  v_used bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('event_media:' || p_event_id::text, 0));
  if p_limit is null or p_bytes <= 0 then
    return;
  end if;
  select photo_bytes + video_bytes into v_used from event_media_usage(p_event_id);
  if coalesce(v_used, 0) + p_bytes > p_limit then
    raise exception 'event media quota reached' using errcode = 'MQ001';
  end if;
end;
$$;
revoke all on function public.reserve_event_media(uuid, bigint, bigint) from public, anon, authenticated;
grant execute on function public.reserve_event_media(uuid, bigint, bigint) to service_role;

create function public.add_event_photo(
  p_id uuid,
  p_event_id uuid,
  p_storage_path text,
  p_bytes bigint,
  p_mime text,
  p_width int,
  p_height int,
  p_uploader_name text,
  p_uploader_device text,
  p_limit bigint
)
returns void
language plpgsql
set search_path = public, extensions, pg_temp
as $$
begin
  perform reserve_event_media(p_event_id, p_bytes, p_limit);
  insert into event_photos (id, event_id, storage_path, bytes, mime, width, height, uploader_name, uploader_device, consent_at)
  values (p_id, p_event_id, p_storage_path, p_bytes, p_mime, p_width, p_height, p_uploader_name, p_uploader_device, now());
end;
$$;
revoke all on function public.add_event_photo(uuid, uuid, text, bigint, text, int, int, text, text, bigint) from public, anon, authenticated;
grant execute on function public.add_event_photo(uuid, uuid, text, bigint, text, int, int, text, text, bigint) to service_role;

create function public.add_event_greeting(
  p_event_id uuid,
  p_guest_id uuid,
  p_rsvp_answer_id uuid,
  p_first_name text,
  p_last_name text,
  p_message text,
  p_video_path text,
  p_video_bytes bigint,
  p_limit bigint
)
returns uuid
language plpgsql
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  perform reserve_event_media(p_event_id, coalesce(p_video_bytes, 0), p_limit);
  insert into event_greetings (event_id, guest_id, rsvp_answer_id, first_name, last_name, message, video_path, video_bytes)
  values (p_event_id, p_guest_id, p_rsvp_answer_id, p_first_name, p_last_name, p_message, p_video_path, p_video_bytes)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_event_greeting(uuid, uuid, uuid, text, text, text, text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.add_event_greeting(uuid, uuid, uuid, text, text, text, text, bigint, bigint) to service_role;

-- 5. Greetings without an album ---------------------------------------------------

-- When the couple was warned that this greeting will be deleted.
alter table public.event_greetings add column retention_notice_sent_at timestamptz;

-- Events up to p_latest_date with greetings but no album, by id after p_after.
-- notice_sent_at: the earliest warning among them (null: not warned yet).
create function public.greetings_without_album(p_latest_date date, p_after uuid, p_limit int)
returns table(event_id uuid, event_date date, couple_names text, venue_id uuid, notice_sent_at timestamptz)
language sql
stable
set search_path = public, extensions, pg_temp
as $$
  select e.id, e.event_date, e.couple_names, e.venue_id, min(g.retention_notice_sent_at)
  from events e
  join event_greetings g on g.event_id = e.id
  where e.event_date <= p_latest_date
    and e.id > p_after
    and not exists (select 1 from event_albums a where a.event_id = e.id)
  group by e.id
  order by e.id
  limit p_limit;
$$;
revoke all on function public.greetings_without_album(date, uuid, int) from public, anon, authenticated;
grant execute on function public.greetings_without_album(date, uuid, int) to service_role;

-- 6. Names for the shared staff login ---------------------------------------------

create function public.venue_audit_staff_names(p_venue_id uuid)
returns setof text
language sql
stable
set search_path = public, pg_temp
as $$
  select distinct staff_name from audit_log
  where venue_id = p_venue_id and staff_name is not null and manager_name is null
  order by 1
  limit 100
$$;
revoke all on function public.venue_audit_staff_names(uuid) from public, anon, authenticated;
grant execute on function public.venue_audit_staff_names(uuid) to service_role;

commit;
