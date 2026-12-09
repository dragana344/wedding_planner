-- 0207 (group E, admin tools): read-only numbers for the admin's venue page
-- and its "Погледни како локалот" view.
--
-- Admin code never reads guests' or couples' planning tables, nor the
-- reservations table, directly (tests/security/admin-static.test.ts). The
-- admin still needs a few totals from them, so these functions hand over
-- only sums and counts — never a name, a phone, an answer or a file path:
--
-- 1. admin_venue_storage: per event of one venue, the album photos and
--    videos, the greeting videos and the invitation photos (bytes, counts).
-- 2. admin_venue_reservation_days: per day, how many reservations a venue
--    has and for how many people.
-- 3. admin_event_guest_numbers: each event's final guest number, as the
--    venue's own reports show it (event_final_guests, 0187).
--
-- service_role only (the admin pages run on the server with it). No new
-- tables or columns: nothing new to erase or export.

begin;

-- 1. Storage per event ---------------------------------------------------------

create or replace function public.admin_venue_storage(p_venue_id uuid)
returns table (
  event_id uuid,
  event_date date,
  couple_names text,
  photo_bytes bigint,
  photo_count int,
  video_bytes bigint,
  video_count int,
  greeting_bytes bigint,
  greeting_count int,
  invitation_bytes bigint,
  invitation_count int
)
language sql
stable
set search_path = public, pg_temp
as $$
  select
    e.id,
    e.event_date,
    e.couple_names,
    coalesce(p.photo_bytes, 0)::bigint,
    coalesce(p.photo_count, 0)::int,
    coalesce(p.video_bytes, 0)::bigint,
    coalesce(p.video_count, 0)::int,
    coalesce(g.bytes, 0)::bigint,
    coalesce(g.n, 0)::int,
    coalesce(i.bytes, 0)::bigint,
    coalesce(i.n, 0)::int
  from events e
  left join lateral (
    select
      sum(ph.bytes) filter (where ph.mime like 'image/%') as photo_bytes,
      count(*) filter (where ph.mime like 'image/%') as photo_count,
      sum(ph.bytes) filter (where ph.mime like 'video/%') as video_bytes,
      count(*) filter (where ph.mime like 'video/%') as video_count
    from event_photos ph
    where ph.event_id = e.id
  ) p on true
  left join lateral (
    select sum(gr.video_bytes) as bytes, count(*) as n
    from event_greetings gr
    where gr.event_id = e.id and gr.video_path is not null
  ) g on true
  -- Invitation photos are named "<event id>-<n>.<ext>" (lib/couple/invitations.ts).
  left join lateral (
    select sum(coalesce((o.metadata->>'size')::bigint, 0)) as bytes, count(*) as n
    from storage.objects o
    where o.bucket_id = 'invitation-photos' and o.name like e.id::text || '-%'
  ) i on true
  where e.venue_id = p_venue_id;
$$;
revoke all on function public.admin_venue_storage(uuid) from public, anon, authenticated;
grant execute on function public.admin_venue_storage(uuid) to service_role;

-- 2. Reservations per day ------------------------------------------------------

create or replace function public.admin_venue_reservation_days(p_venue_id uuid, p_from date, p_to date)
returns table (day date, reservations int, people int, cancelled int, for_events int)
language sql
stable
set search_path = public, pg_temp
as $$
  select
    r.date,
    (count(*) filter (where r.status <> 'cancelled'))::int,
    coalesce(sum(r.party_size) filter (where r.status <> 'cancelled'), 0)::int,
    (count(*) filter (where r.status = 'cancelled'))::int,
    (count(*) filter (where r.event_id is not null and r.status <> 'cancelled'))::int
  from reservations r
  where r.venue_id = p_venue_id and r.date between p_from and p_to
  group by r.date
  order by r.date;
$$;
revoke all on function public.admin_venue_reservation_days(uuid, date, date) from public, anon, authenticated;
grant execute on function public.admin_venue_reservation_days(uuid, date, date) to service_role;

-- 3. Final guest numbers ---------------------------------------------------------

create or replace function public.admin_event_guest_numbers(p_event_ids uuid[])
returns table (event_id uuid, guests int, source text, estimated int)
language sql
stable
set search_path = public, pg_temp
as $$
  select e.id, g.guests, g.source, g.estimated
  from events e
  cross join lateral event_final_guests(e.id, e.guest_count_estimate) g
  where e.id = any(p_event_ids);
$$;
revoke all on function public.admin_event_guest_numbers(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_event_guest_numbers(uuid[]) to service_role;

commit;
