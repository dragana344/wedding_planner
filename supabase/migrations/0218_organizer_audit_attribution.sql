-- 0218: review fixes for 0217.
--   * A reset or removal of an organizer by the venue's manager is audited as
--     the venue's (actor 'staff', manager_name, as 0133 does) instead of the
--     couple's; the venue's routes call these two functions so the manager's
--     name travels in (audit_log is append-only, a wrong actor cannot be fixed).
--   * A profile "save" that changes nothing writes no audit row.

begin;

create or replace function public.audit_event_organizer()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_venue uuid;
  v_action text;
  v_fields text[];
  v_details jsonb := '{}'::jsonb;
  v_manager text := nullif(current_setting('app.manager_name', true), '');
begin
  select venue_id into v_venue from events where id = coalesce(new.event_id, old.event_id);
  if tg_op = 'DELETE' then
    -- Deleted together with its event (cascade): the event is already gone.
    if v_venue is null then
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
      case when new.phone is distinct from old.phone then 'phone' end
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

-- The venue's manager resets an organizer's password; that login's sessions end.
create or replace function public.venue_reset_event_organizer(p_event_id uuid, p_id uuid, p_password text, p_manager_name text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized.';
  end if;
  if char_length(coalesce(p_password, '')) < 10 then
    raise exception 'Лозинката мора да има најмалку 10 знаци.' using errcode = '22023';
  end if;
  if not exists (select 1 from event_co_organizers where id = p_id and event_id = p_event_id and access = 'full') then
    return false;
  end if;
  perform set_config('app.manager_name', coalesce(p_manager_name, ''), true);
  update event_co_organizers
    set password_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
    where id = p_id;
  delete from couple_sessions where organizer_id = p_id;
  return true;
end;
$$;
revoke all on function public.venue_reset_event_organizer(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.venue_reset_event_organizer(uuid, uuid, text, text) to service_role;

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
  perform set_config('app.manager_name', coalesce(p_manager_name, ''), true);
  delete from event_co_organizers where id = p_id and event_id = p_event_id and access = 'full' returning id into v_id;
  return v_id is not null;
end;
$$;
revoke all on function public.venue_remove_event_organizer(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.venue_remove_event_organizer(uuid, uuid, text) to service_role;

commit;
