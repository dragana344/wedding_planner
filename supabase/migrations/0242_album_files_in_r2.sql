-- 0242: guests' album files move to Cloudflare R2 (lib/media/r2.ts). A file
-- there has a path starting with 'albums/'; every other path is still a file
-- in the event-media bucket. When a row goes, its file is queued under the
-- store it is in, so storage-cleanup deletes it there ('r2-media' is the
-- queue's name for R2, not a Supabase bucket). Event erasure deletes the rows
-- (0081), so it is covered by the same trigger; uploads never confirmed are
-- swept from R2 within a day.

create or replace function public.queue_event_media_cleanup()
returns trigger
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_old text;
  v_new text;
begin
  if tg_table_name = 'event_photos' then
    v_old := old.storage_path;
    v_new := case when tg_op = 'DELETE' then null else new.storage_path end;
  else
    v_old := old.video_path;
    v_new := case when tg_op = 'DELETE' then null else new.video_path end;
  end if;
  if v_old is not null and v_old is distinct from v_new then
    insert into public.storage_cleanup_queue (bucket, path)
    values (case when v_old like 'albums/%' then 'r2-media' else 'event-media' end, v_old);
  end if;
  return coalesce(new, old);
end;
$$;
revoke all on function public.queue_event_media_cleanup() from public, anon, authenticated;
