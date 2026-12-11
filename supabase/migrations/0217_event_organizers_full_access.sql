-- 0217: two equal organizers per event, each with their OWN login.
--
-- Until now an event had one shared couple login (event_credentials) and at
-- most one side-limited co-organizer per side (event_co_organizers, 0061).
-- This adds a second kind of row to the SAME table, so the login check, the
-- 5-strike lockout, the per-login sessions (couple_sessions.organizer_id),
-- the own-password change (0203), the username space, the admin unlock (0084)
-- and the erase trigger keep applying to it unchanged:
--   access = 'side' : the old co-organizer (one per side, own side only)
--   access = 'full' : an organizer with the couple's rights over the whole
--                     event (side is null), with name / e-mail / phone.
-- At most two 'full' organizers per event, enforced here. They are not counted
-- by the co_organizers package limit (0083) - open question, see the task notes.
-- The shared login is untouched and keeps working until it is retired.
--
-- Audit: audit_log is append-only and holds ids only; the name, e-mail and
-- phone live on the row (and are erased with it). The readable name of who
-- changed something goes into event_changes.changed_by at write time.

begin;

alter table public.event_co_organizers
  add column access text not null default 'side' check (access in ('side', 'full')),
  add column full_name text check (full_name is null or char_length(btrim(full_name)) between 1 and 120),
  add column email text check (email is null or char_length(email) <= 254),
  add column phone text check (phone is null or char_length(phone) <= 40);

alter table public.event_co_organizers alter column side drop not null;

alter table public.event_co_organizers
  add constraint event_co_organizers_access_shape check (
    (access = 'side' and side is not null and full_name is null and email is null and phone is null)
    or (access = 'full' and side is null and full_name is not null)
  );

-- The package limit (0083) keeps counting only the side-limited co-organizers.
create or replace function public.enforce_co_organizer_limit()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_venue uuid;
  v_limit integer;
  v_count integer;
begin
  if new.access <> 'side' then
    return new;
  end if;
  select venue_id into v_venue from events where id = new.event_id;
  v_limit := feature_limit(v_venue, new.event_id, 'co_organizers');
  if v_limit is not null then
    perform pg_advisory_xact_lock(hashtextextended('ent:co_organizers:' || new.event_id, 0));
    select count(*) into v_count from event_co_organizers where event_id = new.event_id and access = 'side';
    if v_count >= v_limit then
      raise exception 'Достигнат е лимитот од % дополнителни организатори.', v_limit using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_co_organizer_limit() from public, anon, authenticated;

-- At most two full organizers per event; serialised like the package limits.
create or replace function public.enforce_event_organizer_cap()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_count integer;
begin
  if tg_op = 'UPDATE' then
    if new.access is distinct from old.access or new.event_id is distinct from old.event_id then
      raise exception 'Типот на пристап и настанот на организаторот не може да се менуваат.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.access = 'full' then
    perform pg_advisory_xact_lock(hashtextextended('org:full:' || new.event_id, 0));
    select count(*) into v_count from event_co_organizers where event_id = new.event_id and access = 'full';
    if v_count >= 2 then
      raise exception 'Најмногу двајца организатори по настан.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_event_organizer_cap() from public, anon, authenticated;

create trigger event_co_organizers_full_cap
  before insert or update on public.event_co_organizers
  for each row execute function public.enforce_event_organizer_cap();

-- Creates one full organizer. Service role only (the couple's route and the
-- venue's route both call it with the service-role client, after their own
-- checks), like create_co_organizer after 0111.
create or replace function public.create_event_organizer(
  p_event_id uuid,
  p_full_name text,
  p_email text,
  p_phone text,
  p_username text,
  p_password text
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
  if char_length(coalesce(p_password, '')) < 10 then
    raise exception 'Лозинката мора да има најмалку 10 знаци.' using errcode = '22023';
  end if;
  if couple_username_taken(p_username) then
    raise exception 'Корисничкото име е зафатено.' using errcode = '23505';
  end if;
  insert into event_co_organizers (event_id, side, access, full_name, email, phone, username, password_hash)
  values (
    p_event_id, null, 'full', btrim(p_full_name), nullif(btrim(coalesce(p_email, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''),
    p_username, extensions.crypt(p_password, extensions.gen_salt('bf', 10))
  )
  returning id into v_id;
  select venue_id into v_venue from events where id = p_event_id;
  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details)
  values ('couple', 'couple_organizer_added', v_venue, p_event_id, v_id, '{}'::jsonb);
  return v_id;
end;
$$;
revoke all on function public.create_event_organizer(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.create_event_organizer(uuid, text, text, text, text, text) to service_role;

-- Audit for the full organizers' own account: ids and which fields changed,
-- never the values. The own-password change (0203) writes its own row, so this
-- one stands down while it runs; a reset by someone else is recorded here.
create or replace function public.audit_event_organizer()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_venue uuid;
  v_action text;
  v_details jsonb := '{}'::jsonb;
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
    v_action := 'couple_organizer_profile_updated';
    v_details := jsonb_build_object('fields', to_jsonb(array_remove(array[
      case when new.full_name is distinct from old.full_name then 'full_name' end,
      case when new.email is distinct from old.email then 'email' end,
      case when new.phone is distinct from old.phone then 'phone' end
    ], null)));
  end if;
  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details)
  values ('couple', v_action, v_venue, coalesce(new.event_id, old.event_id), coalesce(new.id, old.id), v_details);
  return coalesce(new, old);
end;
$$;
revoke all on function public.audit_event_organizer() from public, anon, authenticated;

create trigger event_organizers_audit_update
  after update of password_hash, full_name, email, phone on public.event_co_organizers
  for each row
  when (new.access = 'full')
  execute function public.audit_event_organizer();

-- A removal that comes from the event itself being deleted is not audited per
-- organizer (the function skips it: the event's own row covers it).
create trigger event_organizers_audit_delete
  after delete on public.event_co_organizers
  for each row
  when (old.access = 'full')
  execute function public.audit_event_organizer();

commit;
