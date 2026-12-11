-- 0211 (group D, tasks D2 + D4): an optional photo on each agenda item, and
-- who each item is for.
--
-- Photo (D2): photo_path names a file in the private event-media bucket,
-- under <event id>/agenda/... Nothing reads it from the browser: the couple's
-- routes check the item belongs to their event and mint a short signed link.
-- The file follows its row through the 0038 cleanup queue (replaced, removed
-- with the item), and event erasure (erase_event_media, 0081) already sweeps
-- everything under <event id>/. No storage policy is added: the bucket stays
-- service-role only.
--
-- Audience (D4): an item is either
--   'restaurant' - at the restaurant, so every guest sees it, or
--   'all_day'    - part of the whole day, seen only by guests who are with
--                  the couple all day.
-- and a guest is either 'all_day' (sees everything) or 'restaurant_only'
-- (sees only the restaurant items). Defaults keep every existing invitation
-- exactly as it is: existing items are 'restaurant' (everyone sees them),
-- existing guests are 'all_day' (see everything).

alter table public.event_agenda_items add column photo_path text;
alter table public.event_agenda_items add constraint event_agenda_items_photo_path_len
  check (photo_path is null or char_length(photo_path) <= 300);
alter table public.event_agenda_items add column audience text not null default 'restaurant';
alter table public.event_agenda_items add constraint event_agenda_items_audience_check
  check (audience in ('restaurant', 'all_day'));

alter table public.event_guests add column attendance text not null default 'all_day';
alter table public.event_guests add constraint event_guests_attendance_check
  check (attendance in ('all_day', 'restaurant_only'));

-- The file goes with the row (queue_photo_cleanup, 0038, takes the bucket).
create trigger event_agenda_items_queue_cleanup
  after delete or update of photo_path on public.event_agenda_items
  for each row execute function public.queue_photo_cleanup('event-media');

-- Uploading or removing the photo happens on its own, apart from the item's
-- text, so it must not make an open edit form "stale" against itself
-- (same as event_invitations.photo_path in 0202).
drop trigger event_agenda_items_touch_updated_at on public.event_agenda_items;
create trigger event_agenda_items_touch_updated_at
  before update on public.event_agenda_items
  for each row execute function public.touch_updated_at('sort_order', 'photo_path');
