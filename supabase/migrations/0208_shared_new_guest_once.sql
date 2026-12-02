-- 0208: two shared-link answers under the same new name make one guest.
--
-- The shared link matches a typed name against the guest list in the app
-- (lib/couple/rsvp-match.ts: scripts, loose name keys, phone), then calls
-- apply_rsvp_answer (0184), which creates the guest when the match said
-- "new". Two answers at the same moment both read the list before either
-- guest existed, so both created one.
--
-- apply_shared_new_guest_answer serialises the "new guest" writes of one
-- event (a transaction-level advisory lock) and refuses one decided on a
-- guest list that has changed since (p_seen_guests, the number of guests the
-- app matched against): RA004. The app then reads the list again and decides
-- again, so the second answer finds the first one's guest. The matching stays
-- in one place, the app.

create function public.apply_shared_new_guest_answer(
  p_event_id uuid,
  p_new_name text,
  p_answer jsonb,
  p_phone text,
  p_record jsonb,
  p_seen_guests int
)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('apply_shared_new_guest_answer:' || p_event_id::text, 0));
  if (select count(*) from event_guests where event_id = p_event_id) <> p_seen_guests then
    raise exception 'the guest list changed since the answer was matched' using errcode = 'RA004';
  end if;
  return apply_rsvp_answer(p_event_id, null, p_new_name, p_answer, true, p_phone, false, p_record);
end;
$$;

revoke all on function public.apply_shared_new_guest_answer(uuid, text, jsonb, text, jsonb, int) from public, anon, authenticated;
grant execute on function public.apply_shared_new_guest_answer(uuid, text, jsonb, text, jsonb, int) to service_role;
