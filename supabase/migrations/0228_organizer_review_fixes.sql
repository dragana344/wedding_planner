-- 0227: fixes from the independent review of 0217-0226.
--   * Regenerating the password of a RETIRED shared login is refused: the new
--     password could never sign in (the venue/admin would hand out a dead login).
--   * The venue cannot remove the last organizer while the shared login is
--     retired (nobody would be able to sign in).
--   * Erasing an event's personal data removes its organizers without writing a
--     per-organizer 'couple_organizer_removed' audit row as if the couple did it.
--   * No organizer can be added to an event whose personal data was erased.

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
  if exists (select 1 from event_credentials where event_id = p_event_id and retired_at is not null) then
    raise exception 'Заедничката најава е исклучена. Ресетирајте ја лозинката на организаторот.' using errcode = 'P0001';
  end if;
  perform set_config('app.manager_name', p_manager_name, true);
  update event_credentials
    set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
    where event_id = p_event_id;
  delete from couple_sessions where event_id = p_event_id and organizer_id is null;
end;
$$;
revoke all on function public.regenerate_event_password(uuid, text, text) from public, anon, authenticated;
grant execute on function public.regenerate_event_password(uuid, text, text) to service_role;

create or replace function public.venue_remove_event_organizer(p_event_id uuid, p_id uuid, p_manager_name text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized.';
  end if;
  if exists (select 1 from event_credentials where event_id = p_event_id and retired_at is not null)
     and not exists (select 1 from event_co_organizers where event_id = p_event_id and access = 'full' and id <> p_id) then
    raise exception 'Ова е последниот организатор. Прво вклучете ја заедничката најава или додадете друг организатор.' using errcode = 'P0001';
  end if;
  perform set_config('app.manager_name', coalesce(p_manager_name, ''), true);
  delete from event_co_organizers where id = p_id and event_id = p_event_id and access = 'full' returning id into v_id;
  return v_id is not null;
end;
$$;
revoke all on function public.venue_remove_event_organizer(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.venue_remove_event_organizer(uuid, uuid, text) to service_role;

create or replace function public.audit_event_organizer()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_venue uuid;
  v_erased timestamptz;
  v_action text;
  v_fields text[];
  v_details jsonb := '{}'::jsonb;
  v_manager text := nullif(current_setting('app.manager_name', true), '');
begin
  select venue_id, personal_data_erased_at into v_venue, v_erased from events where id = coalesce(new.event_id, old.event_id);
  if tg_op = 'DELETE' then
    -- Deleted together with its event (cascade, the event is gone) or by the
    -- erasure of its personal data: the event's own audit row covers both.
    if v_venue is null or v_erased is not null then
      return old;
    end if;
    v_action := 'couple_organizer_removed';
  elsif new.password_hash is distinct from old.password_hash then
    if coalesce(current_setting('app.couple_password_change', true), '') = '1' then
      return new;
    end if;
    v_action := 'couple_organizer_password_reset';
  else
    v_fields := array_remove(array[
      case when new.full_name is distinct from old.full_name then 'full_name' end,
      case when new.email is distinct from old.email then 'email' end,
      case when new.phone is distinct from old.phone then 'phone' end,
      case when new.party is distinct from old.party then 'party' end
    ], null);
    if coalesce(array_length(v_fields, 1), 0) = 0 then
      return new;
    end if;
    v_action := 'couple_organizer_profile_updated';
    v_details := jsonb_build_object('fields', to_jsonb(v_fields));
  end if;
  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details, manager_name)
  values (case when v_manager is null then 'couple' else 'staff' end, v_action, v_venue,
          coalesce(new.event_id, old.event_id), coalesce(new.id, old.id), v_details, v_manager);
  return coalesce(new, old);
end;
$$;
revoke all on function public.audit_event_organizer() from public, anon, authenticated;

-- The profile audit trigger also fires on a party change now.
drop trigger event_organizers_audit_update on public.event_co_organizers;
create trigger event_organizers_audit_update
  after update of password_hash, full_name, email, phone, party on public.event_co_organizers
  for each row
  when (new.access = 'full')
  execute function public.audit_event_organizer();

-- No organizer for an erased event (create_event_organizer as in 0220, plus that check).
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
  v_erased timestamptz;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized to set credentials for this event.';
  end if;
  select venue_id, personal_data_erased_at into v_venue, v_erased from events where id = p_event_id;
  if v_erased is not null then
    raise exception 'Личните податоци на овој настан се избришани.' using errcode = 'P0001';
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
  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details, manager_name)
  values (case when nullif(p_manager_name, '') is null then 'couple' else 'staff' end, 'couple_organizer_added', v_venue, p_event_id, v_id, '{}'::jsonb, nullif(p_manager_name, ''));
  return v_id;
end;
$$;
revoke all on function public.create_event_organizer(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_event_organizer(uuid, text, text, text, text, text, text, text) to service_role;

commit;
