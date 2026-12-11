-- 0220: client decisions on the two organizers (0217).
--   * For a wedding the two organizers are the bride and the groom: an
--     optional `party` label ('bride' | 'groom'), at most one of each per
--     event. It is a label, not a restriction: the rights stay equal.
--   * An organizer's e-mail is required (phone stays optional). The check is
--     NOT VALID so rows made before it are left alone; every new or updated
--     organizer row must have one.
--   * The venue can retire the shared couple login once at least one organizer
--     exists (and bring it back). A retired login is refused at sign-in like
--     any wrong password and its open sessions end; nothing is deleted.
--   * create_event_organizer takes the party and, when the venue calls it, the
--     manager's name, so the audit row says who did it (0133 style).

begin;

alter table public.event_co_organizers
  add column party text check (party in ('bride', 'groom')),
  add constraint event_organizers_party_full check (party is null or access = 'full'),
  add constraint event_organizers_email_required check (access = 'side' or email is not null) not valid;

create unique index event_organizers_party_unique on public.event_co_organizers (event_id, party) where party is not null;

alter table public.event_credentials add column retired_at timestamptz;

-- verify_event_credentials as in 0045, plus: a retired shared login is refused
-- exactly like an unknown username (same bcrypt work, no counters touched).
create or replace function public.verify_event_credentials(p_username text, p_password text)
returns table(event_id uuid, error_code text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  cred event_credentials%rowtype;
begin
  select * into cred from event_credentials where username = p_username;
  if not found or cred.retired_at is not null then
    perform extensions.crypt(p_password, '$2a$10$amopzlEf9bwgwGGHg6UB4.q/rWaHJe5KyNsVOImbMPY31VjPUGeW6');
    return query select null::uuid, 'invalid'::text;
    return;
  end if;

  if cred.locked_until is not null and cred.locked_until > now() then
    return query select null::uuid, 'locked'::text;
    return;
  end if;

  if cred.password_hash = extensions.crypt(p_password, cred.password_hash) then
    update event_credentials set failed_attempts = 0, locked_until = null
      where event_credentials.event_id = cred.event_id;
    return query select cred.event_id, null::text;
  else
    update event_credentials
      set failed_attempts = failed_attempts + 1,
          locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else locked_until end
      where event_credentials.event_id = cred.event_id;
    return query select null::uuid, 'invalid'::text;
  end if;
end;
$$;

drop function if exists public.create_event_organizer(uuid, text, text, text, text, text);
create or replace function public.create_event_organizer(
  p_event_id uuid,
  p_full_name text,
  p_email text,
  p_phone text,
  p_party text,
  p_username text,
  p_password text,
  p_manager_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
  v_venue uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized to set credentials for this event.';
  end if;
  if char_length(btrim(coalesce(p_full_name, ''))) = 0 then
    raise exception 'Внесете име и презиме.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_email, ''))) = 0 then
    raise exception 'Внесете е-пошта.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_password, '')) < 10 then
    raise exception 'Лозинката мора да има најмалку 10 знаци.' using errcode = '22023';
  end if;
  if couple_username_taken(p_username) then
    raise exception 'Корисничкото име е зафатено.' using errcode = '23505';
  end if;
  if nullif(p_party, '') is not null and exists (
    select 1 from event_co_organizers where event_id = p_event_id and access = 'full' and party = p_party
  ) then
    raise exception 'Оваа улога е веќе зафатена.' using errcode = '23505';
  end if;
  insert into event_co_organizers (event_id, side, access, full_name, email, phone, party, username, password_hash)
  values (
    p_event_id, null, 'full', btrim(p_full_name), btrim(p_email), nullif(btrim(coalesce(p_phone, '')), ''), nullif(p_party, ''),
    p_username, extensions.crypt(p_password, extensions.gen_salt('bf', 10))
  )
  returning id into v_id;
  select venue_id into v_venue from events where id = p_event_id;
  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details, manager_name)
  values (case when nullif(p_manager_name, '') is null then 'couple' else 'staff' end, 'couple_organizer_added', v_venue, p_event_id, v_id, '{}'::jsonb, nullif(p_manager_name, ''));
  return v_id;
end;
$$;
revoke all on function public.create_event_organizer(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_event_organizer(uuid, text, text, text, text, text, text, text) to service_role;

-- The venue retires the shared couple login (never the last way in: an
-- organizer must exist) or brings it back.
create or replace function public.venue_set_shared_login_retired(p_event_id uuid, p_retired boolean, p_manager_name text)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_venue uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized.';
  end if;
  if p_retired and not exists (select 1 from event_co_organizers where event_id = p_event_id and access = 'full') then
    raise exception 'Прво додадете барем еден организатор.' using errcode = 'P0001';
  end if;
  update event_credentials set retired_at = case when p_retired then now() else null end where event_id = p_event_id;
  if not found then
    raise exception 'Заедничката најава не постои.' using errcode = 'P0001';
  end if;
  if p_retired then
    delete from couple_sessions where event_id = p_event_id and organizer_id is null;
  end if;
  select venue_id into v_venue from events where id = p_event_id;
  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details, manager_name)
  values ('staff', case when p_retired then 'couple_shared_login_retired' else 'couple_shared_login_restored' end, v_venue, p_event_id, p_event_id, '{}'::jsonb, nullif(p_manager_name, ''));
end;
$$;
revoke all on function public.venue_set_shared_login_retired(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.venue_set_shared_login_retired(uuid, boolean, text) to service_role;

commit;
