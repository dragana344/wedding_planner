-- 0208 (group E, review fixes). 0205–0207 are applied; their objects are
-- changed here (create or replace / alter), never in place.
--
-- 1. my_venue_restriction() (0205) is SECURITY DEFINER and was executable
--    by anon: signed-in users only now. A request without a session never
--    reaches it (lib/venue/restriction-gate.ts treats the refusal as "no
--    venue", and the route answers its own 401).
-- 2. "Paid until" follows the payments both ways: a payment whose period is
--    moved earlier, or deleted, while paid_until is its old period end, sets
--    paid_until to the latest period end of the venue's remaining payments
--    (null when none is left). A later period still moves it forward. An
--    edit that keeps the period, and a paid_until the admin set by hand to a
--    date that is not that payment's end, stay as they are.
-- 3. Payments outlive their venue (accounting): venue_payments.venue_id is
--    set to null when the venue is deleted and venue_name keeps the venue's
--    name (filled on insert, refreshed just before the venue is deleted).
--    The admin still lists them ("Плаќања од избришани локали").
-- 4. The manager's name on a venue answer / forward (0206 checks 1–100
--    characters, trimmed) is trimmed and cut to 100 characters on the way
--    in, so a long manager name (up to 200) never fails the answer.
-- 5. Storage per venue: the venue's own files (logo, event showcase photos,
--    menu item photos) and unconfirmed uploads left in pending/ folders, on
--    top of 0207's per-event numbers; and one total per venue for the
--    admin's venue list.
-- 6. Couples' tickets still with the venue and unanswered for over 3 days
--    (Skopje dates): the admin inbox's "Чека кај локалот > 3 дена" filter
--    and the admin badge.
--
-- New functions are service_role only (the admin pages run on the server
-- with it), except where said. Applies on a fresh database (no data
-- dependency; the backfill is a plain update).

begin;

-- ---------------------------------------------------------------------------
-- 1. my_venue_restriction: no anon

revoke all on function public.my_venue_restriction() from public, anon;
grant execute on function public.my_venue_restriction() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. paid_until follows payment edits and deletions (latest: 0205)

create or replace function public.venue_payment_extends_paid_until()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- The old period end was what paid_until stood on: recount from what is left.
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.period_to < old.period_to) then
    if old.venue_id is not null then
      update venues v
      set paid_until = (select max(p.period_to) from venue_payments p where p.venue_id = old.venue_id)
      where v.id = old.venue_id and v.paid_until = old.period_to;
    end if;
  end if;
  -- A later period end carries paid_until forward, never back.
  if tg_op in ('INSERT', 'UPDATE') and new.venue_id is not null then
    update venues set paid_until = new.period_to
    where id = new.venue_id and (paid_until is null or paid_until < new.period_to);
  end if;
  return null;
end;
$$;
revoke all on function public.venue_payment_extends_paid_until() from public, anon, authenticated;

drop trigger venue_payment_extends_paid_until on public.venue_payments;
create trigger venue_payment_extends_paid_until
  after insert or update of period_to or delete on public.venue_payments
  for each row execute function public.venue_payment_extends_paid_until();

-- ---------------------------------------------------------------------------
-- 3. Payments outlive the venue

alter table public.venue_payments
  alter column venue_id drop not null,
  drop constraint venue_payments_venue_id_fkey,
  add constraint venue_payments_venue_id_fkey foreign key (venue_id) references public.venues(id) on delete set null,
  add column venue_name text check (venue_name is null or char_length(venue_name) <= 500);

update public.venue_payments p set venue_name = v.name from public.venues v where v.id = p.venue_id and p.venue_name is null;

create index venue_payments_orphaned_idx on public.venue_payments (received_on desc) where venue_id is null;

create or replace function public.venue_payments_fill_venue_name()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.venue_id is not null and new.venue_name is null then
    new.venue_name := (select name from venues where id = new.venue_id);
  end if;
  return new;
end;
$$;
revoke all on function public.venue_payments_fill_venue_name() from public, anon, authenticated;

create trigger venue_payments_fill_venue_name
  before insert on public.venue_payments
  for each row execute function public.venue_payments_fill_venue_name();

-- The name the venue had when it was deleted (it may have been renamed
-- since a payment was recorded).
create or replace function public.venues_keep_payment_names()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update venue_payments set venue_name = old.name where venue_id = old.id;
  return old;
end;
$$;
revoke all on function public.venues_keep_payment_names() from public, anon, authenticated;

create trigger venues_keep_payment_names
  before delete on public.venues
  for each row execute function public.venues_keep_payment_names();

-- ---------------------------------------------------------------------------
-- 4. A venue person's name on a ticket always fits

-- Whitespace collapsed, trimmed, at most 100 characters; "Локалот" when
-- nothing is left. A missing name stays missing (0206's checks still
-- refuse a venue answer or a forward with no name at all).
create or replace function public.support_person_name(p_name text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case when p_name is null then null
    else coalesce(nullif(btrim(left(btrim(regexp_replace(p_name, '\s+', ' ', 'g')), 100)), ''), 'Локалот') end;
$$;
revoke all on function public.support_person_name(text) from public, anon, authenticated;
grant execute on function public.support_person_name(text) to service_role;

create or replace function public.support_messages_fit_author_name()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.author = 'venue' then
    new.author_name := public.support_person_name(new.author_name);
  end if;
  return new;
end;
$$;
revoke all on function public.support_messages_fit_author_name() from public, anon, authenticated;

create trigger support_messages_fit_author_name
  before insert or update of author, author_name on public.support_ticket_messages
  for each row execute function public.support_messages_fit_author_name();

create or replace function public.support_tickets_fit_forwarded_by()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.forwarded_at is not null then
    new.forwarded_by := public.support_person_name(new.forwarded_by);
  end if;
  return new;
end;
$$;
revoke all on function public.support_tickets_fit_forwarded_by() from public, anon, authenticated;

create trigger support_tickets_fit_forwarded_by
  before insert or update of forwarded_at, forwarded_by on public.support_tickets
  for each row execute function public.support_tickets_fit_forwarded_by();

-- ---------------------------------------------------------------------------
-- 5. Storage: the venue's own files and pending leftovers

-- kind: 'logo' (event-showcase-photos <venue>/logo-*), 'showcase' (the
-- venue's other photos there: event showcase photos), 'menu'
-- (menu-item-photos <venue>/*), 'pending' (unconfirmed uploads: the venue's
-- pending/<venue>/* and its events' pending/<event>/* in the album buckets;
-- the hourly sweep removes them).
create or replace function public.admin_venue_storage_extra(p_venue_id uuid)
returns table (kind text, bytes bigint, files int)
language sql
stable
set search_path = public, pg_temp
as $$
  with objs as (
    select
      case
        when o.bucket_id = 'event-showcase-photos' and o.name like p_venue_id::text || '/logo-%' then 'logo'
        when o.bucket_id = 'event-showcase-photos' and o.name like p_venue_id::text || '/%' then 'showcase'
        when o.bucket_id = 'menu-item-photos' and o.name like p_venue_id::text || '/%' then 'menu'
        else 'pending'
      end as kind,
      coalesce((o.metadata->>'size')::bigint, 0) as size
    from storage.objects o
    where (o.bucket_id in ('event-showcase-photos', 'menu-item-photos')
           and (o.name like p_venue_id::text || '/%' or o.name like 'pending/' || p_venue_id::text || '/%'))
       or (o.bucket_id in ('event-media', 'event-media-uploads')
           and o.name like 'pending/%'
           and split_part(o.name, '/', 2) in (select e.id::text from events e where e.venue_id = p_venue_id))
  )
  select kind, sum(size)::bigint, count(*)::int from objs group by kind;
$$;
revoke all on function public.admin_venue_storage_extra(uuid) from public, anon, authenticated;
grant execute on function public.admin_venue_storage_extra(uuid) to service_role;

-- One total per venue (the admin's venue list): 0207's per-event numbers
-- plus the venue's own files above.
create or replace function public.admin_venues_storage_totals(p_venue_ids uuid[])
returns table (venue_id uuid, bytes bigint)
language sql
stable
set search_path = public, pg_temp
as $$
  select
    v.id,
    (coalesce((select sum(s.photo_bytes + s.video_bytes + s.greeting_bytes + s.invitation_bytes) from admin_venue_storage(v.id) s), 0)
     + coalesce((select sum(x.bytes) from admin_venue_storage_extra(v.id) x), 0))::bigint
  from venues v
  where v.id = any(p_venue_ids);
$$;
revoke all on function public.admin_venues_storage_totals(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_venues_storage_totals(uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Couples' tickets waiting at the venue

-- Still with the venue, not closed, the last word is the couple's (or no
-- answer at all), and that was more than p_days Skopje days before p_today.
create or replace function public.admin_stale_venue_ticket_ids(p_today date, p_days int default 3)
returns setof uuid
language sql
stable
set search_path = public, pg_temp
as $$
  select t.id
  from support_tickets t
  where t.submitted_by = 'couple'
    and t.routed_to = 'venue'
    and t.status <> 'done'
    and (t.last_message_at at time zone 'Europe/Skopje')::date < p_today - p_days
    and coalesce(
      (select m.author from support_ticket_messages m where m.ticket_id = t.id order by m.created_at desc, m.id desc limit 1),
      'requester'
    ) = 'requester';
$$;
revoke all on function public.admin_stale_venue_ticket_ids(date, int) from public, anon, authenticated;
grant execute on function public.admin_stale_venue_ticket_ids(date, int) to service_role;

commit;
