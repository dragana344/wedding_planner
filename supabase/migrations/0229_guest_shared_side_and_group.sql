-- 0229: a guest can be on the "shared" (Заедничка) side, and carry a free-text
-- group / family name (e.g. "Семејство Петровски") the couple uses to filter,
-- seat and answer for a whole group at once. No new table: the group is just
-- the text on the guest; attendance stays on event_guests.attendance (0211).

alter table public.event_guests drop constraint event_guests_side_check;
alter table public.event_guests add constraint event_guests_side_check
  check (side is null or side in ('bride', 'groom', 'shared'));

alter table public.event_guests add column group_name text;
alter table public.event_guests add constraint event_guests_group_name_len
  check (group_name is null or char_length(group_name) between 1 and 60);

create index event_guests_event_group_idx on public.event_guests (event_id, group_name);
