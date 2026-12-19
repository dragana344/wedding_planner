-- 0240: the levels a venue can be on are the ones the price cards sell.
--
-- The landing page offers Основен, Про and Премиум and, in its questions, a
-- trial account with one hall, one active event and 30 guests. None of the
-- four existed as a plan unless an admin had made it by hand, and PREMIUM
-- switched off reports and branding that the free Стандарден has.
--
-- Only adds: a plan that already has the name (or, for the trial, the same
-- limits) is left exactly as it is, and no venue changes plan. The limits are
-- the ones the landing page already states. Not public: couples see only the
-- packages for events on /couple/packages.

begin;

insert into public.plans (name, description, sort_order)
select v.name, v.description, v.sort_order
from (values
  ('Пробен', 'Проба по демо: 1 просторија, 1 активен настан, до 30 гости.', 1),
  ('Основен', 'До 2 простории, неограничени настани и гости, албум 5 GB.', 2),
  ('Про', 'Неограничен број простории, сите дизајни на покана, видео честитки, албум 20 GB, чување 30 дена.', 3),
  ('Премиум', 'Сè од Про, брендирање, извештаи, албум 100 GB, чување 60 дена.', 4)
) as v(name, description, sort_order)
where not exists (select 1 from public.plans p where lower(p.name) = lower(v.name))
  and not (
    v.name = 'Пробен'
    and exists (
      select 1
      from public.plan_features r
      join public.plan_features e on e.plan_id = r.plan_id and e.feature_key = 'max_active_events' and e.limit_value = 1
      where r.feature_key = 'max_rooms' and r.limit_value = 1
    )
  );

-- Every key of the catalogue for each plan made above. A plan that was there
-- before already has its rows (an admin's plan is saved with all of them).
insert into public.plan_features (plan_id, feature_key, enabled, limit_value)
select p.id, k,
  case p.name
    when 'Пробен' then k in ('invitation', 'seating', 'agenda', 'checklist', 'reservations', 'floor_plan',
                             'max_guests', 'max_rooms', 'max_active_events', 'storage_gb', 'photo_retention_days',
                             'max_video_seconds', 'co_organizers')
    when 'Основен' then k not in ('invitation_all_templates', 'video_greetings', 'reports', 'venue_branding')
    when 'Про' then k not in ('reports', 'venue_branding')
    else true
  end,
  case k
    when 'max_rooms' then case p.name when 'Пробен' then 1 when 'Основен' then 2 end
    when 'max_active_events' then case p.name when 'Пробен' then 1 end
    when 'max_guests' then case p.name when 'Пробен' then 30 end
    when 'storage_gb' then case p.name when 'Про' then 20 when 'Премиум' then 100 else 5 end
    when 'photo_retention_days' then case p.name when 'Про' then 30 when 'Премиум' then 60 else 15 end
    when 'max_video_seconds' then 30
    else null
  end
from public.plans p,
     unnest(array['invitation','invitation_all_templates','invitation_photo','seating','custom_menu',
                  'budget','checklist','agenda','locations','notes','max_guests',
                  'reservations','floor_plan','showcase_photos','max_rooms','max_active_events','reports',
                  'photo_album','guest_greetings','video_greetings','reminders','personal_invite_links','print_qr',
                  'storage_gb','photo_retention_days','co_organizers','venue_branding','max_video_seconds']) as k
where p.name in ('Пробен', 'Основен', 'Про', 'Премиум')
  and not exists (select 1 from public.plan_features f where f.plan_id = p.id);

-- PREMIUM costs more than Стандарден, so it never has less.
update public.plan_features f
set enabled = true
from public.plans p
where p.id = f.plan_id and p.name = 'PREMIUM' and f.feature_key in ('reports', 'venue_branding') and not f.enabled;

-- The cards as 0085 seeded them said nothing about the limits (and promised
-- "наскоро"). Cards the admin has edited since are left alone.
update public.pricing_cards set features = array[
  'До 2 простории со распоред на маси', 'Неограничени настани и гости', 'Дигитална покана со потврда на доаѓање',
  'Распоред на седење, буџет и чеклиста за парот', 'Албум со фотографии од гостите (5 GB)']
where name = 'Основен'
  and features = array['1 локал', 'До 2 простории', 'Управување со настани', 'Резервации', 'Распоред на маси'];
update public.pricing_cards set features = array[
  'Сè од Основен', 'Неограничен број простории', 'Сите дизајни на покана', 'Видео честитки од гостите',
  'Албум од 20 GB, чување 30 дена']
where name = 'Про'
  and features = array['Сè од Основен', 'Менија и пакети', 'Буџет и чеклиста за парови', 'Дигитални покани со QR код', 'Известувања (наскоро)'];
update public.pricing_cards set features = array[
  'Сè од Про', 'Брендирање по мерка на локалот', 'Извештаи и аналитика', 'Албум од 100 GB, чување 60 дена', 'Приоритетна поддршка']
where name = 'Премиум'
  and features = array['Сè од Про', 'Брендирање по мерка на локалот', 'Извештаи и аналитика', 'Приоритетна поддршка'];

commit;
