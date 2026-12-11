-- 0226: the side-limited co-organizer (0061: one login per side of the family,
-- sees only that side's guests) is gone. The client wants two equal organizers
-- who both see everything (0217/0220), so nobody needs a half-rights login.
--
-- Nothing is deleted: any existing access = 'side' row stays in the table, but
-- it can no longer sign in (refused exactly like an unknown username: same
-- bcrypt work, no counters), its open sessions end, and no new one can be made.
-- Refusing is the safe choice: treating such a login as an organizer would
-- silently GIVE it rights it never had.

begin;

create or replace function public.verify_couple_login(p_username text, p_password text)
returns table(event_id uuid, organizer_id uuid, side text, error_code text)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  co event_co_organizers%rowtype;
begin
  if exists (select 1 from event_credentials c where c.username = p_username) then
    return query select v.event_id, null::uuid, null::text, v.error_code from verify_event_credentials(p_username, p_password) v;
    return;
  end if;

  select * into co from event_co_organizers c where c.username = p_username and c.access = 'full';
  if not found then
    perform extensions.crypt(p_password, '$2a$10$amopzlEf9bwgwGGHg6UB4.q/rWaHJe5KyNsVOImbMPY31VjPUGeW6');
    return query select null::uuid, null::uuid, null::text, 'invalid'::text;
    return;
  end if;

  if co.locked_until is not null and co.locked_until > now() then
    return query select null::uuid, null::uuid, null::text, 'locked'::text;
    return;
  end if;

  if co.password_hash = extensions.crypt(p_password, co.password_hash) then
    update event_co_organizers set failed_attempts = 0, locked_until = null where id = co.id;
    return query select co.event_id, co.id, co.side, null::text;
  else
    update event_co_organizers
      set failed_attempts = failed_attempts + 1,
          locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else locked_until end
      where id = co.id;
    return query select null::uuid, null::uuid, null::text, 'invalid'::text;
  end if;
end;
$$;
revoke all on function public.verify_couple_login(text, text) from public, anon, authenticated;
grant execute on function public.verify_couple_login(text, text) to service_role;

delete from couple_sessions where organizer_id in (select id from event_co_organizers where access = 'side');

-- No new side-limited co-organizer can be made.
create or replace function public.create_co_organizer(p_event_id uuid, p_side text, p_username text, p_password text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  raise exception 'Ко-организатори по страна повеќе не постојат. Додадете организатор.' using errcode = 'P0001';
end;
$$;
revoke all on function public.create_co_organizer(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_co_organizer(uuid, text, text, text) to service_role;

commit;
