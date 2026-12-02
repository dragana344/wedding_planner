-- 0202 (group D, task "planning lists", decision 3): two people editing the
-- same thing. A note, a guest, an agenda item and the invitation each carry
-- an updated_at that the database itself moves on every real change; an edit
-- sends the updated_at it loaded, and a save made from an older version is
-- refused ("Некој друг го измени ова во меѓувреме.", lib/api/stale.ts).
--
-- updated_at is a version stamp, not personal data: it goes with its row
-- (cascade on event erasure), so nothing new to erase or export.
--
-- The guest answering through the invitation is never checked against it:
-- apply_rsvp_answer (0184) does not read updated_at, it only moves it.

alter table public.event_guests add column updated_at timestamptz not null default now();
alter table public.event_agenda_items add column updated_at timestamptz not null default now();
alter table public.event_invitations add column updated_at timestamptz not null default now();
-- event_notes has had updated_at since 0028, set by the app; from here the trigger owns it.

-- Moves updated_at when the row really changed. The trigger's arguments name
-- columns that do not count as a change of the thing itself (an agenda
-- item's place in the order, when a guest's invitation was sent): changing
-- only those leaves the stamp alone, so reordering the programme or the
-- reminder going out never makes someone's open form "stale".
-- clock_timestamp(), not now(): two changes inside one transaction (the RSVP
-- apply does several) must still give two different stamps.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_ignored text[] := array['updated_at'];
begin
  if tg_nargs > 0 then
    v_ignored := v_ignored || tg_argv[0:tg_nargs - 1];
  end if;
  if (to_jsonb(old) - v_ignored) is distinct from (to_jsonb(new) - v_ignored) then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function public.touch_updated_at() from public, anon, authenticated;

create trigger event_notes_touch_updated_at
  before update on public.event_notes
  for each row execute function public.touch_updated_at();

-- sort_order: moving an item up or down renumbers its neighbours too (0154).
create trigger event_agenda_items_touch_updated_at
  before update on public.event_agenda_items
  for each row execute function public.touch_updated_at('sort_order');

-- photo_path: the photo is uploaded on its own, apart from the design and the message.
create trigger event_invitations_touch_updated_at
  before update on public.event_invitations
  for each row execute function public.touch_updated_at('photo_path');

-- Sending bookkeeping (marked as sent, the reminder going out) is not a
-- change of the guest. Their answer is — whoever gave it.
create trigger event_guests_touch_updated_at
  before update on public.event_guests
  for each row execute function public.touch_updated_at('invitation_sent_at', 'invitation_channel', 'reminder_sent_at');

-- A guest's menu split lives in its own table (0115), but it is part of the
-- guest's answer: changing it moves the guest's stamp too. When the guest is
-- being deleted (the counts cascade) there is no row left to touch.
create or replace function public.touch_guest_on_menu_counts()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  update event_guests
  set updated_at = clock_timestamp()
  where id = coalesce(new.guest_id, old.guest_id);
  return null;
end;
$$;

revoke all on function public.touch_guest_on_menu_counts() from public, anon, authenticated;

create trigger event_guest_menu_counts_touch_guest
  after insert or update or delete on public.event_guest_menu_counts
  for each row execute function public.touch_guest_on_menu_counts();
