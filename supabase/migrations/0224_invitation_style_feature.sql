-- A new lockable feature, `invitation_style`: the couple's own font and colour
-- palette on the invitation (0222). Owner decision 2026-12-11: it can be
-- unlocked per package, and an admin can open it for one event alone (the
-- event override list below). Packages that already include all invitation
-- templates (the premium ones) start with it on; the others start with it off.
begin;

alter table public.plan_features drop constraint plan_features_feature_key_check;
alter table public.plan_features add constraint plan_features_feature_key_check check (feature_key in (
    'invitation','invitation_all_templates','invitation_style','invitation_photo','seating','custom_menu','budget',
    'checklist','agenda','locations','notes','max_guests','reservations',
    'floor_plan','showcase_photos','max_rooms','max_active_events','reports','photo_album',
    'guest_greetings','video_greetings','reminders','personal_invite_links','print_qr','storage_gb',
    'photo_retention_days','co_organizers','venue_branding','max_video_seconds'));
alter table public.venue_feature_overrides drop constraint venue_feature_overrides_feature_key_check;
alter table public.venue_feature_overrides add constraint venue_feature_overrides_feature_key_check check (feature_key in (
    'invitation','invitation_all_templates','invitation_style','invitation_photo','seating','custom_menu','budget',
    'checklist','agenda','locations','notes','max_guests','reservations',
    'floor_plan','showcase_photos','max_rooms','max_active_events','reports','photo_album',
    'guest_greetings','video_greetings','reminders','personal_invite_links','print_qr','storage_gb',
    'photo_retention_days','co_organizers','venue_branding','max_video_seconds'));
alter table public.event_feature_overrides drop constraint event_feature_overrides_feature_key_check;
alter table public.event_feature_overrides add constraint event_feature_overrides_feature_key_check check (feature_key in (
    'invitation','invitation_all_templates','invitation_style','invitation_photo','seating','custom_menu',
    'budget','checklist','agenda','locations','notes','max_guests',
    'photo_album','guest_greetings','video_greetings','reminders','personal_invite_links','print_qr',
    'storage_gb','photo_retention_days','co_organizers','max_video_seconds'));

create or replace function public.effective_features(p_venue_id uuid, p_event_id uuid default null)
returns table(feature_key text, enabled boolean, limit_value integer)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' and not public.is_venue_staff_for(p_venue_id) then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  if p_event_id is not null and not exists (select 1 from events where id = p_event_id and venue_id = p_venue_id) then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;
  return query
  with keys(k) as (
    select unnest(array['invitation','invitation_all_templates','invitation_style','invitation_photo','seating','custom_menu',
                        'budget','checklist','agenda','locations','notes','max_guests',
                        'reservations','floor_plan','showcase_photos','max_rooms','max_active_events','reports',
                  'photo_album','guest_greetings','video_greetings','reminders','personal_invite_links','print_qr',
                  'storage_gb','photo_retention_days','co_organizers',
                  'venue_branding','max_video_seconds'])
  ),
  plan_row as (select plan_id from venues where id = p_venue_id),
  -- Compute the raw (pre-gating) limit and the resolved `enabled` together, so
  -- the final projection can force limit_value to 0 whenever the feature is
  -- disabled — a plan or override row can carry a stale/irrelevant
  -- limit_value alongside enabled = false, and a disabled max_guests must
  -- never read back as unlimited.
  resolved as (
    select
      keys.k as r_key,
      coalesce(eo.enabled, vo.enabled, pf.enabled, false) as r_enabled,
      case
        when eo.limit_override then eo.limit_value
        when vo.limit_override then vo.limit_value
        when pf.plan_id is not null then pf.limit_value
        else 0
      end as r_raw_limit
    from keys
    left join plan_features pf on pf.plan_id = (select plan_id from plan_row) and pf.feature_key = keys.k
    left join venue_feature_overrides vo on vo.venue_id = p_venue_id and vo.feature_key = keys.k
    left join event_feature_overrides eo on p_event_id is not null and eo.event_id = p_event_id and eo.feature_key = keys.k
  )
  -- Columns are aliased r_* above and selected via resolved.* here: the
  -- function's own OUT parameters (feature_key, enabled, limit_value) become
  -- PL/pgSQL variables in scope for the whole function body, and a bare
  -- `enabled` in this final SELECT is ambiguous between that variable and the
  -- CTE column (observed: "column reference \"enabled\" is ambiguous").
  select resolved.r_key, resolved.r_enabled, case when resolved.r_enabled then resolved.r_raw_limit else 0 end
  from resolved;
end;
$$;

-- The same on/off as "all templates" for every existing package.
insert into public.plan_features (plan_id, feature_key, enabled, limit_value)
select p.id, 'invitation_style', coalesce(t.enabled, false), null
from public.plans p
left join public.plan_features t on t.plan_id = p.id and t.feature_key = 'invitation_all_templates'
on conflict (plan_id, feature_key) do nothing;

commit;
