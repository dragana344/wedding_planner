-- 0214 (group D follow-up): the admin's storage numbers count the agenda
-- items' photos (0211).
--
-- They sit in the private event-media bucket under <event id>/agenda/, which
-- neither admin_venue_storage (0207) nor admin_venue_storage_extra (0208)
-- looked at. admin_venue_storage_extra gets one more kind, 'agenda': it comes
-- out on its own line in the venue's storage panel and, because
-- admin_venues_storage_totals (0208) and the inspect overview already add up
-- everything the extra function returns, in every total. Only sums and counts
-- leave the database, never a path. Everything else of 0208's definition is
-- kept as it was.

create or replace function public.admin_venue_storage_extra(p_venue_id uuid)
returns table (kind text, bytes bigint, files int)
language sql
stable
set search_path = public, pg_temp
as $$
  with objs as (
    select
      case
        when o.bucket_id = 'event-showcase-photos' and o.name like p_venue_id::text || '/logo-%' then 'logo'
        when o.bucket_id = 'event-showcase-photos' and o.name like p_venue_id::text || '/%' then 'showcase'
        when o.bucket_id = 'menu-item-photos' and o.name like p_venue_id::text || '/%' then 'menu'
        when o.bucket_id = 'event-media' and o.name not like 'pending/%' then 'agenda'
        else 'pending'
      end as kind,
      coalesce((o.metadata->>'size')::bigint, 0) as size
    from storage.objects o
    where (o.bucket_id in ('event-showcase-photos', 'menu-item-photos')
           and (o.name like p_venue_id::text || '/%' or o.name like 'pending/' || p_venue_id::text || '/%'))
       or (o.bucket_id in ('event-media', 'event-media-uploads')
           and o.name like 'pending/%'
           and split_part(o.name, '/', 2) in (select e.id::text from events e where e.venue_id = p_venue_id))
       or (o.bucket_id = 'event-media'
           and split_part(o.name, '/', 2) = 'agenda'
           and split_part(o.name, '/', 1) in (select e.id::text from events e where e.venue_id = p_venue_id))
  )
  select kind, sum(size)::bigint, count(*)::int from objs group by kind;
$$;
revoke all on function public.admin_venue_storage_extra(uuid) from public, anon, authenticated;
grant execute on function public.admin_venue_storage_extra(uuid) to service_role;
