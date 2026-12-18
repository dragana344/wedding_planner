-- 0237: gaps inside one venue (plan 2026-12-18, T0.3 and T0.7).
--
-- 1. venue_login_alerts: a change of a venue login's password or email, however
--    it was made. The shared login's session can call Auth's own "update user"
--    directly, past our routes, so the change is caught on auth.users itself.
--    It is written to the audit log and queued here; lib/venue/login-alerts.ts emails the owner and stamps
--    notified_at. previous_email is where a changed email's alert must go; it
--    is cleared once the alert is sent.
-- 2. The layout lock's PIN hash is no longer readable by staff, and checking
--    the PIN is a server route with an attempt limit (the function answered
--    any signed-in caller without one). venue_manager_elevations.layout_unlocked_at
--    remembers the unlock for that manager login, so the server can require it
--    for walls, doors and the room's size.
-- 3. Menu photos go through the server like the logo: staff no longer write
--    the bucket themselves (a manager does, after the file is checked).

begin;

create table public.venue_login_alerts (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  user_id uuid not null,
  kind text not null check (kind in ('password', 'email')),
  previous_email text,
  changed_at timestamptz not null default now(),
  notified_at timestamptz
);
create index venue_login_alerts_venue_idx on public.venue_login_alerts (venue_id);
create index venue_login_alerts_pending_idx on public.venue_login_alerts (changed_at) where notified_at is null;
alter table public.venue_login_alerts enable row level security;
revoke all on public.venue_login_alerts from public, anon, authenticated;
grant select, insert, update, delete on public.venue_login_alerts to service_role;

-- Never raises: this runs inside Auth's own update of the user, and a failed
-- alert must not stop anyone from signing in or changing a password.
create or replace function public.venue_login_changed()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_venue uuid;
begin
  select venue_id into v_venue from venue_staff where user_id = new.id limit 1;
  if v_venue is null then
    return null;
  end if;
  if old.encrypted_password is distinct from new.encrypted_password then
    insert into venue_login_alerts (venue_id, user_id, kind) values (v_venue, new.id, 'password');
    insert into audit_log (action, actor_type, venue_id, target_id)
      values ('venue_login_password_changed', 'system', v_venue, new.id);
  end if;
  if old.email is distinct from new.email then
    insert into venue_login_alerts (venue_id, user_id, kind, previous_email) values (v_venue, new.id, 'email', old.email);
    insert into audit_log (action, actor_type, venue_id, target_id)
      values ('venue_login_email_changed', 'system', v_venue, new.id);
  end if;
  return null;
exception when others then
  raise warning 'venue_login_changed failed: %', sqlstate;
  return null;
end;
$$;
revoke all on function public.venue_login_changed() from public, anon, authenticated;

create trigger venue_login_changed
  after update of encrypted_password, email on auth.users
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password or old.email is distinct from new.email)
  execute function public.venue_login_changed();

-- 2. A column can't be taken out of a table-wide grant, so the grant is
-- replaced by one on every other column. A column added to venues later needs
-- its own `grant select (column)` if staff read it.
do $$
declare
  v_columns text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_columns
  from information_schema.columns
  where table_schema = 'public' and table_name = 'venues' and column_name <> 'layout_lock_password_hash';
  revoke select on public.venues from authenticated, anon;
  execute format('grant select (%s) on public.venues to authenticated', v_columns);
end;
$$;
create or replace function public.verify_venue_layout_password(p_venue_id uuid, p_password text)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from venues
    where id = p_venue_id
      and layout_lock_password_hash = extensions.crypt(p_password, layout_lock_password_hash)
  );
$$;
revoke execute on function public.verify_venue_layout_password(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_venue_layout_password(uuid, text) to service_role;

alter table public.venue_manager_elevations add column layout_unlocked_at timestamptz;

-- 3.
drop policy "venue staff upload own menu item photos" on storage.objects;
drop policy "venue staff update own menu item photos" on storage.objects;
drop policy "venue staff delete own menu item photos" on storage.objects;

commit;
