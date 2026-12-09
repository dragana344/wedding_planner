-- 0205 (group E, task E1): manual billing and the venue restriction levels.
--
-- 1. Billing is manual (decision 1): each venue has a billing period (monthly
--    or yearly), a "paid until" date and a payment history the platform
--    admin records by hand (venue_payments). A payment whose period ends
--    after paid_until moves paid_until to that end. Nothing happens to the
--    venue on its own when it is overdue: the admin home lists it and the
--    admin chooses what to do.
-- 2. Restriction levels (decision 4) replace the old on/off block:
--    venues.restriction is 'none', 'warning' (a banner), 'read_only' (staff
--    and couples can look and export, every change is refused) or 'blocked'
--    (BlockedScreen, as before), with the reason the venue sees.
--    restriction is the source of truth. blocked_at/blocked_reason stay as a
--    mirror kept by a trigger (blocked_at = when it was blocked, the reason
--    with it), so an older reader or writer of those two columns keeps
--    working; a write to only the old columns moves restriction too.
-- 3. Read-only in the database: the few writes staff still make from the
--    browser (a new booking and its tables, menu item photos) now need a
--    venue that is neither read-only nor blocked (is_venue_writable_for).
--    Every other venue write goes through /api/venue routes, refused there
--    (lib/venue/restriction-gate.ts asks my_venue_restriction()).
--
-- venue_payments is the platform's own business record about the venue (no
-- guest or couple data); it goes with the venue (on delete cascade, so
-- delete_venue_account needs no change). Admin/service role only.

begin;

-- ---------------------------------------------------------------------------
-- 1. Billing

alter table public.venues
  add column billing_period text not null default 'monthly' check (billing_period in ('monthly', 'yearly')),
  add column paid_until date;

create table public.venue_payments (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  received_on date not null,
  amount numeric(12, 2) not null check (amount > 0),
  period_from date not null,
  period_to date not null,
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  -- The admin who recorded it (an auth.users id, platform staff).
  created_by uuid,
  check (period_to >= period_from)
);
create index venue_payments_venue_idx on public.venue_payments (venue_id, received_on desc);

alter table public.venue_payments enable row level security;
revoke all on public.venue_payments from anon, authenticated;
grant all on public.venue_payments to service_role;

-- A payment (new, or its period moved later) carries paid_until to the end
-- of its period, never back. Deleting one leaves paid_until alone: the
-- admin corrects it by hand.
create function public.venue_payment_extends_paid_until()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update venues set paid_until = greatest(paid_until, new.period_to)
  where id = new.venue_id and (paid_until is null or paid_until < new.period_to);
  return null;
end;
$$;
revoke all on function public.venue_payment_extends_paid_until() from public, anon, authenticated;

create trigger venue_payment_extends_paid_until
  after insert or update of period_to on public.venue_payments
  for each row execute function public.venue_payment_extends_paid_until();

-- ---------------------------------------------------------------------------
-- 2. Restriction levels

alter table public.venues
  add column restriction text not null default 'none' check (restriction in ('none', 'warning', 'read_only', 'blocked')),
  add column restriction_reason text check (restriction_reason is null or char_length(restriction_reason) <= 1000),
  add column restricted_at timestamptz;

-- Existing blocks keep their date and reason.
update public.venues
set restriction = 'blocked', restriction_reason = blocked_reason, restricted_at = blocked_at
where blocked_at is not null;

-- Staff never change the plan, the restriction or the billing. Latest
-- definition: 0048; only the new columns are added to the guard.
create or replace function public.venues_protect_admin_columns()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if auth.role() in ('anon', 'authenticated')
     and (new.plan_id is distinct from old.plan_id or new.blocked_at is distinct from old.blocked_at
          or new.blocked_reason is distinct from old.blocked_reason
          or new.restriction is distinct from old.restriction
          or new.restriction_reason is distinct from old.restriction_reason
          or new.restricted_at is distinct from old.restricted_at
          or new.billing_period is distinct from old.billing_period
          or new.paid_until is distinct from old.paid_until) then
    raise exception 'Only the platform admin can change the plan, block state or billing.' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Keeps blocked_at/blocked_reason a mirror of restriction (see the header).
-- A change of restriction wins; a write to only the old columns (an older
-- caller blocking or unblocking) moves restriction instead. restricted_at
-- is when the current level was set; none clears it and the reason.
create function public.venues_sync_restriction()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_level_changed boolean := tg_op = 'INSERT'
    or new.restriction is distinct from old.restriction
    or new.restriction_reason is distinct from old.restriction_reason;
  v_legacy_changed boolean := tg_op = 'UPDATE'
    and (new.blocked_at is distinct from old.blocked_at or new.blocked_reason is distinct from old.blocked_reason);
begin
  if (tg_op = 'INSERT' and new.restriction = 'none' and new.blocked_at is not null)
     or (tg_op = 'UPDATE' and not v_level_changed and v_legacy_changed) then
    if new.blocked_at is not null then
      new.restriction := 'blocked';
      new.restriction_reason := new.blocked_reason;
      new.restricted_at := new.blocked_at;
    elsif new.restriction = 'blocked' then
      new.restriction := 'none';
    end if;
  end if;

  if new.restriction = 'none' then
    new.restriction_reason := null;
    new.restricted_at := null;
  elsif tg_op = 'INSERT' then
    new.restricted_at := coalesce(new.restricted_at, now());
  elsif new.restriction is distinct from old.restriction and new.restricted_at is not distinct from old.restricted_at then
    new.restricted_at := now();
  end if;

  if new.restriction = 'blocked' then
    new.blocked_at := new.restricted_at;
    new.blocked_reason := new.restriction_reason;
  else
    new.blocked_at := null;
    new.blocked_reason := null;
  end if;
  return new;
end;
$$;
revoke all on function public.venues_sync_restriction() from public, anon, authenticated;

-- After venues_protect_admin_columns (triggers fire in name order), so a
-- staff session is refused before anything is derived.
create trigger venues_sync_restriction before insert or update on public.venues
  for each row execute function public.venues_sync_restriction();

-- A blocked venue's staff see nothing through RLS (spec D8), now read from
-- restriction. Latest definition: 0048; keeps its signature, SECURITY
-- DEFINER, stable, search_path and grants. Read-only and warning venues
-- keep reading.
create or replace function public.is_venue_staff_for(target_venue_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
  select exists (
    select 1 from venue_staff s join venues v on v.id = s.venue_id
    where s.user_id = auth.uid() and s.venue_id = target_venue_id and v.restriction <> 'blocked'
  )
  and public.staff_mfa_satisfied();
$$;

-- Same as is_venue_staff_for, for a write: a read-only venue is refused too.
create function public.is_venue_writable_for(target_venue_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public, extensions, pg_temp
as $$
  select exists (
    select 1 from venue_staff s join venues v on v.id = s.venue_id
    where s.user_id = auth.uid() and s.venue_id = target_venue_id and v.restriction in ('none', 'warning')
  )
  and public.staff_mfa_satisfied();
$$;
revoke all on function public.is_venue_writable_for(uuid) from public, anon;
grant execute on function public.is_venue_writable_for(uuid) to authenticated, service_role;

-- The signed-in staff member's venue level, null for anyone else (anon, a
-- couple, an admin). The /api/venue write gate asks this on every change.
create function public.my_venue_restriction()
returns text
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select v.restriction from venue_staff s join venues v on v.id = s.venue_id
  where s.user_id = auth.uid()
  limit 1;
$$;
revoke all on function public.my_venue_restriction() from public;
grant execute on function public.my_venue_restriction() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. The browser's remaining writes need a writable venue

-- Reservations (latest: 0017): reading stays with is_venue_staff_for, the
-- writes (only the booking form's insert is granted, 0189) need a writable venue.
drop policy "venue staff manage own reservations" on public.reservations;
create policy "venue staff read own reservations" on public.reservations
  for select using (
    is_venue_staff_for(venue_id)
    and exists (select 1 from rooms where rooms.id = reservations.room_id and rooms.venue_id = reservations.venue_id)
  );
create policy "venue staff manage own reservations" on public.reservations
  for all using (
    is_venue_writable_for(venue_id)
    and exists (select 1 from rooms where rooms.id = reservations.room_id and rooms.venue_id = reservations.venue_id)
  ) with check (
    is_venue_writable_for(venue_id)
    and exists (select 1 from rooms where rooms.id = reservations.room_id and rooms.venue_id = reservations.venue_id)
  );

-- Latest: 0189.
drop policy "venue staff add tables to a new booking" on public.reservation_tables;
create policy "venue staff add tables to a new booking" on public.reservation_tables
  for insert
  with check (
    exists (
      select 1 from reservations
      join room_layout_elements on room_layout_elements.id = reservation_tables.layout_element_id
      where reservations.id = reservation_tables.reservation_id
        and is_venue_writable_for(reservations.venue_id)
        and room_layout_elements.room_id = reservations.room_id
    )
    and public.reservation_tables_first_claim(reservation_id)
  );

-- Latest: 0096 (no column is granted for update any more, kept for safety).
drop policy "venue staff updates own event (unguarded columns only)" on public.events;
create policy "venue staff updates own event (unguarded columns only)" on public.events
  for update using (is_venue_writable_for(venue_id)) with check (is_venue_writable_for(venue_id));

-- Menu item photos (latest: 0031 / 0007): same roles as before.
drop policy "venue staff upload own menu item photos" on storage.objects;
create policy "venue staff upload own menu item photos" on storage.objects
  for insert
  with check (bucket_id = 'menu-item-photos' and public.is_venue_writable_for((storage.foldername(name))[1]::uuid));
drop policy "venue staff update own menu item photos" on storage.objects;
create policy "venue staff update own menu item photos" on storage.objects
  for update to authenticated
  using (bucket_id = 'menu-item-photos' and public.is_venue_writable_for((storage.foldername(name))[1]::uuid))
  with check (bucket_id = 'menu-item-photos' and public.is_venue_writable_for((storage.foldername(name))[1]::uuid));
drop policy "venue staff delete own menu item photos" on storage.objects;
create policy "venue staff delete own menu item photos" on storage.objects
  for delete
  using (bucket_id = 'menu-item-photos' and public.is_venue_writable_for((storage.foldername(name))[1]::uuid));

commit;
