-- 0200 (group D, task 1): the guests' album remembers which device added each
-- photo or video, so the same phone can list "Вашите прикачени" and delete
-- its own uploads (/api/e/<token>/mine).
--
-- uploader_device is never the device's id itself: the album page's cookie
-- (album_device, lib/media/device.ts) holds a random id, and this column
-- holds a keyed hash of it made for this one event (HMAC, 64 hex characters),
-- so the same phone can't be followed from one wedding's album to another's.
-- Null for uploads from before this migration. The rows are deleted with the
-- album (0080 erase_event_media), so nothing new to erase.

alter table public.event_photos
  add column uploader_device text check (uploader_device ~ '^[0-9a-f]{64}$');

create index event_photos_uploader_device_idx
  on public.event_photos (event_id, uploader_device, created_at desc)
  where uploader_device is not null;
