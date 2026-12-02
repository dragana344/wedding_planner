-- 0203 (group D, tasks 4b and 5a).
--
-- 4b. The couple changes their own password on the new "Сметка" page
-- (/couple/account). change_couple_password checks the current password with
-- the login's own check (verify_couple_login, so a wrong one counts towards
-- the same lockout: 5 failures, 15 minutes), stores the new one and ends
-- every OTHER session of that same login — all in one call. A co-organizer
-- (0061) changes their own password the same way; the couple's main login
-- and the other side's co-organizer are separate logins and stay signed in.
-- The venue's "Генерирај нова лозинка" (regenerate_event_password) is
-- untouched and still overrides everything.
--
-- Audit: 'couple_password_changed', actor 'couple', no names and nothing
-- secret. The existing trigger on event_credentials would also write
-- 'couple_password_regenerated' (the venue's action) for the same update, so
-- it now stands down while the couple's own change is running.
--
-- 5a. When an event's date moves, the couple's reminder (0062) moves by the
-- same number of days, at the same Skopje clock time. If that time has
-- already passed, the reminder goes back to the default (15 days before at
-- 10:00). event_reminders.date_change_note remembers which of the two
-- happened, for the note on the couple's Гости page, until the couple next
-- saves the reminder. A reminder that is being sent or was sent is left
-- alone; one the couple switched off moves quietly and stays off.

begin;

-- ---------------------------------------------------------------------------
-- 4b: the couple's own password change

create or replace function public.change_couple_password(
  p_event_id uuid,
  p_organizer_id uuid,
  p_current text,
  p_new text,
  p_keep_session text
)
returns text
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_username text;
  v_error text;
  v_ok boolean;
  v_ended int;
begin
  if char_length(coalesce(p_new, '')) < 10 then
    raise exception 'Лозинката мора да има најмалку 10 знаци.' using errcode = '22023';
  end if;

  -- The row lock makes two attempts at once count one after the other.
  if p_organizer_id is null then
    select username into v_username from event_credentials where event_id = p_event_id for update;
  else
    select username into v_username from event_co_organizers where id = p_organizer_id and event_id = p_event_id for update;
  end if;
  if v_username is null then
    return 'invalid';
  end if;

  select v.error_code, (v.event_id = p_event_id and v.organizer_id is not distinct from p_organizer_id)
    into v_error, v_ok
    from verify_couple_login(v_username, p_current) v;
  if not coalesce(v_ok, false) then
    return coalesce(v_error, 'invalid');
  end if;

  perform set_config('app.couple_password_change', '1', true);
  if p_organizer_id is null then
    update event_credentials
      set password_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
      where event_id = p_event_id;
  else
    update event_co_organizers
      set password_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
      where id = p_organizer_id;
  end if;
  perform set_config('app.couple_password_change', '', true);

  -- p_keep_session is the stored value (the cookie's SHA-256, 0032).
  delete from couple_sessions
    where event_id = p_event_id
      and organizer_id is not distinct from p_organizer_id
      and token is distinct from p_keep_session;
  get diagnostics v_ended = row_count;

  insert into audit_log (actor_type, action, venue_id, event_id, target_id, details)
  select 'couple', 'couple_password_changed', e.venue_id, e.id, coalesce(p_organizer_id, e.id),
         jsonb_build_object(
           'login', case when p_organizer_id is null then 'couple' else 'co_organizer' end,
           'other_sessions_ended', v_ended
         )
  from events e where e.id = p_event_id;

  return null;
end;
$$;
revoke all on function public.change_couple_password(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.change_couple_password(uuid, uuid, text, text, text) to service_role;

drop trigger event_credentials_audit_password on public.event_credentials;
create trigger event_credentials_audit_password
  after update of password_hash on public.event_credentials
  for each row
  when (
    old.password_hash is distinct from new.password_hash
    and coalesce(current_setting('app.couple_password_change', true), '') <> '1'
  )
  execute function public.audit_staff_action();

-- ---------------------------------------------------------------------------
-- 5a: the reminder follows the event date

alter table public.event_reminders
  add column date_change_note text check (date_change_note in ('moved', 'reset'));

create or replace function public.events_move_reminder_with_date()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  r event_reminders%rowtype;
  v_moved timestamptz;
begin
  select * into r from event_reminders where event_id = new.id for update;
  -- No row: the default time applies and follows the date by itself.
  if not found or r.status not in ('scheduled', 'cancelled') then
    return null;
  end if;

  -- Whole days on the Skopje clock, so 16:30 stays 16:30 across a clock change.
  v_moved := ((r.send_at at time zone 'Europe/Skopje') + make_interval(days => new.event_date - old.event_date))
             at time zone 'Europe/Skopje';
  if v_moved > now() then
    -- A reminder already back on the default stays marked as such.
    update event_reminders
      set send_at = v_moved,
          date_change_note = case when r.status = 'scheduled' then coalesce(nullif(r.date_change_note, 'moved'), 'moved') end,
          updated_at = now()
      where event_id = new.id;
  else
    update event_reminders
      set send_at = default_reminder_at(new.event_date),
          date_change_note = case when r.status = 'scheduled' then 'reset' end,
          updated_at = now()
      where event_id = new.id;
  end if;
  return null;
end;
$$;
revoke all on function public.events_move_reminder_with_date() from public, anon, authenticated;

create trigger events_move_reminder_with_date
  after update of event_date on public.events
  for each row
  when (old.event_date is distinct from new.event_date)
  execute function public.events_move_reminder_with_date();

commit;
