-- 0209 (pack D, guests list): a guest the couple typed into the list by hand
-- ("Нов гостин") is marked, so the list can tell "рачно додаден" guests from
-- digital ones (answered through the shared invitation link, or imported).
--
-- Not personal data and no behaviour hangs on it: the guest's answer, party
-- and menus count everywhere exactly as before. Existing rows are digital
-- (false); only the couple's add form sets it to true.
--
-- The 0202 touch trigger would move updated_at on a change of this column,
-- but nothing updates it after the insert.

alter table public.event_guests add column added_manually boolean not null default false;
