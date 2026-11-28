-- 0185 (group C task 1): event lists never lose events; search over all dates.
--
-- The venue's event lists used to load the 1000 oldest events and work on
-- those in the browser; a venue with a long history lost its newest events.
-- Lists now load by date window and by page, and need two things from here:
--
-- 1. venue_event_counts(): the numbers on Настани's tiles and filter chips
--    (and the dashboard's "upcoming" count) without loading every event.
--    Security invoker: RLS decides which events the caller sees.
-- 2. venue_search_events() / venue_search_reservations(): one search box over
--    every date — by couple/guest name, phone, date (day + month, optional
--    year) and hall name. Every typed word must appear in the name or the
--    hall ("ана марко" finds "Ана & Марко"), case-insensitively and taken
--    literally (% and _ are escaped); each word may also come with its
--    Latin/Cyrillic spelling. Phones match on their digits, ignoring spaces
--    and a leading 0 / +389.
--    An event's phone is a manager-only column (0117): only the service role
--    (a route that checked the manager login) may search by it.
--
-- The existing (venue_id, event_date, start_time) and (venue_id, date,
-- start_time) indexes serve every query here; no new index is needed.

begin;

-- A typed search term as a literal ILIKE "contains" pattern.
create function public.search_contains_pattern(p_term text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select '%' || replace(replace(replace(p_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

-- A phone's digits without the country prefix or the leading 0, so
-- "070 123 456", "+389 70 123 456" and "0038970123456" all read "70123456".
create function public.search_phone_digits(p_phone text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select regexp_replace(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), '^(00389|389|0)', '');
$$;

-- Every word (or its other-script spelling, same position in p_alts) appears in the text.
create function public.search_all_words_match(p_text text, p_words text[], p_alts text[])
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(cardinality(p_words), 0) > 0 and not exists (
    select 1 from unnest(p_words, coalesce(p_alts, p_words)) as w(word, alt)
    where not (
      coalesce(p_text, '') ilike search_contains_pattern(w.word)
      or coalesce(p_text, '') ilike search_contains_pattern(coalesce(w.alt, w.word))
    )
  );
$$;

-- The search functions below call these as the signed-in staff member.
grant execute on function public.search_contains_pattern(text) to authenticated, service_role;
grant execute on function public.search_phone_digits(text) to authenticated, service_role;
grant execute on function public.search_all_words_match(text, text[], text[]) to authenticated, service_role;

create function public.venue_event_counts(p_venue_id uuid, p_today date, p_week_end date, p_month_end date)
returns json
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select json_build_object(
    'total', count(*),
    'upcoming_list', count(*) filter (where e.event_date >= p_today),
    'today_list', count(*) filter (where e.event_date = p_today),
    'week_list', count(*) filter (where e.event_date between p_today and p_week_end),
    'month_list', count(*) filter (where e.event_date between p_today and p_month_end),
    'past_list', count(*) filter (where e.event_date < p_today),
    'after_today', count(*) filter (where e.event_date > p_today),
    'upcoming_active', count(*) filter (where e.status <> 'cancelled' and e.event_date > p_today),
    'today_active', count(*) filter (where e.status <> 'cancelled' and e.event_date = p_today),
    'month_active', count(*) filter (where e.status <> 'cancelled' and e.event_date between p_today and p_month_end),
    'guests_active', coalesce(sum(e.guest_count_estimate) filter (where e.status <> 'cancelled'), 0)
  )
  from events e
  where e.venue_id = p_venue_id;
$$;
revoke all on function public.venue_event_counts(uuid, date, date, date) from public, anon;
grant execute on function public.venue_event_counts(uuid, date, date, date) to authenticated, service_role;

create function public.venue_search_events(
  p_venue_id uuid,
  p_words text[],
  p_alts text[],
  p_digits text,
  p_day int,
  p_month int,
  p_year int,
  p_today date,
  p_limit int
)
returns table (
  id uuid,
  couple_names text,
  event_date date,
  start_time time,
  end_time time,
  status text,
  event_type text,
  event_type_label text,
  room_ids uuid[]
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and not is_venue_staff_for(p_venue_id) then
    raise exception 'Not allowed to read this venue''s events.' using errcode = '42501';
  end if;
  -- The couple's phone is manager-only (0117): only a route that checked the
  -- manager login (it uses the service role) may search by it.
  if p_digits is not null and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Searching by phone needs a manager login.' using errcode = '42501';
  end if;
  return query
    select e.id, e.couple_names, e.event_date, e.start_time, e.end_time, e.status, e.event_type, e.event_type_label,
      coalesce((select array_agg(er.room_id order by er.room_id) from event_rooms er where er.event_id = e.id), '{}')
    from events e
    where e.venue_id = p_venue_id
      and (
        search_all_words_match(
          e.couple_names || ' ' || coalesce((select string_agg(r.name, ' ') from event_rooms er join rooms r on r.id = er.room_id where er.event_id = e.id), ''),
          p_words, p_alts)
        or (p_digits is not null and search_phone_digits(e.contact_phone) like '%' || p_digits || '%')
        or (
          p_day is not null and p_month is not null
          and extract(day from e.event_date) = p_day
          and extract(month from e.event_date) = p_month
          and (p_year is null or extract(year from e.event_date) = p_year)
        )
      )
    -- What is coming first (nearest first), then the past, newest first.
    order by (e.event_date < p_today),
      case when e.event_date >= p_today then e.event_date end asc,
      e.event_date desc,
      e.start_time asc nulls last,
      e.id
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;
revoke all on function public.venue_search_events(uuid, text[], text[], text, int, int, int, date, int) from public, anon, authenticated;
grant execute on function public.venue_search_events(uuid, text[], text[], text, int, int, int, date, int) to authenticated, service_role;

create function public.venue_search_reservations(
  p_venue_id uuid,
  p_words text[],
  p_alts text[],
  p_digits text,
  p_day int,
  p_month int,
  p_year int,
  p_today date,
  p_limit int
)
returns table (
  id uuid,
  guest_name text,
  phone text,
  date date,
  start_time time,
  end_time time,
  party_size int,
  status text,
  room_id uuid,
  event_id uuid
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select r.id, r.guest_name, r.phone, r.date, r.start_time, r.end_time, r.party_size, r.status, r.room_id, r.event_id
  from reservations r
  where r.venue_id = p_venue_id
    and (
      search_all_words_match(r.guest_name || ' ' || coalesce((select ro.name from rooms ro where ro.id = r.room_id), ''), p_words, p_alts)
      or (p_digits is not null and search_phone_digits(r.phone) like '%' || p_digits || '%')
      or (
        p_day is not null and p_month is not null
        and extract(day from r.date) = p_day
        and extract(month from r.date) = p_month
        and (p_year is null or extract(year from r.date) = p_year)
      )
    )
  order by (r.date < p_today),
    case when r.date >= p_today then r.date end asc,
    r.date desc,
    r.start_time asc,
    r.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
$$;
revoke all on function public.venue_search_reservations(uuid, text[], text[], text, int, int, int, date, int) from public, anon;
grant execute on function public.venue_search_reservations(uuid, text[], text[], text, int, int, int, date, int) to authenticated, service_role;

commit;
