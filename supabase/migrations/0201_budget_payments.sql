-- 0201 (group D, budget — decisions 5b and 3).
--
-- 1. A budget line gets a list of payments (date, amount, who paid, a short
--    note). "Paid" for a line is the sum of its payments.
-- 2. event_budget_items gets updated_at, so a save made from an older
--    version of the line is refused ("Некој друг го измени ова во
--    меѓувреме.", lib/api/stale.ts).
--
-- event_budget_items.paid_amount stays, as the total the database keeps equal
-- to the sum of the line's payments — so everything that reads it (the
-- budget summary, the keepsake, the data export) works as before. The venue
-- never reads this table.
--
-- Erasure: the payments go with their line (on delete cascade), and
-- erase_event_personal_data already deletes the event's lines, so there is
-- nothing new to erase.

-- ---------------------------------------------------------------------------
-- 1. The line's version stamp

alter table public.event_budget_items
  add column updated_at timestamptz not null default now();

-- Moves only when the line itself changes (its name, amounts planned, notes):
-- a payment being added keeps the total in step (below) without making
-- someone's open "Измени" form stale. clock_timestamp(), not now(): two
-- changes inside one transaction must still give two different stamps.
create function public.budget_items_touch_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if row(new.category, new.custom_label, new.name, new.estimated_amount, new.notes)
     is distinct from row(old.category, old.custom_label, old.name, old.estimated_amount, old.notes) then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

revoke all on function public.budget_items_touch_updated_at() from public, anon, authenticated;

create trigger event_budget_items_touch_updated_at
  before update on public.event_budget_items
  for each row execute function public.budget_items_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Payments

-- Lets a payment point at its line AND that line's event in one foreign key,
-- so a payment's event_id can never disagree with its line's.
alter table public.event_budget_items
  add constraint event_budget_items_id_event_key unique (id, event_id);

create table public.event_budget_payments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null,
  event_id uuid not null,
  amount numeric not null check (amount > 0 and amount < 1e12),
  paid_on date,
  -- Who paid ("Марко", "родителите").
  paid_by text check (paid_by is null or char_length(paid_by) <= 60),
  note text check (note is null or char_length(note) <= 200),
  created_at timestamptz not null default now(),
  constraint event_budget_payments_item_fkey
    foreign key (item_id, event_id) references public.event_budget_items (id, event_id) on delete cascade
);
create index event_budget_payments_item_idx on public.event_budget_payments (item_id);
create index event_budget_payments_event_idx on public.event_budget_payments (event_id);

-- Same access as every couple table: RLS on with no policies, service role only.
alter table public.event_budget_payments enable row level security;
revoke all on public.event_budget_payments from anon, authenticated;
grant all on public.event_budget_payments to service_role;

-- What was paid so far becomes the line's first payment.
insert into public.event_budget_payments (item_id, event_id, amount, paid_on, paid_by, created_at)
select i.id, i.event_id, i.paid_amount, i.payment_date, nullif(left(btrim(coalesce(i.paid_by, '')), 60), ''), i.created_at
from public.event_budget_items i
where i.paid_amount > 0
  and not exists (select 1 from public.event_budget_payments p where p.item_id = i.id);

-- ---------------------------------------------------------------------------
-- 3. paid_amount = the sum of the line's payments, kept by the database

-- After any change to a payment: recount its line. The line is locked first
-- (no key update: the payment's own foreign-key check holds a key-share lock
-- on it, which a plain "for update" would deadlock with), so two payments
-- added at the same moment are both counted. A line that is being deleted
-- (its payments cascade) is simply not found.
create function public.budget_payments_sync_paid()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_item uuid;
  v_total numeric;
begin
  foreach v_item in array (
    case tg_op
      when 'INSERT' then array[new.item_id]
      when 'DELETE' then array[old.item_id]
      else array[new.item_id, old.item_id]
    end
  ) loop
    perform 1 from event_budget_items where id = v_item for no key update;
    select coalesce(sum(amount), 0) into v_total from event_budget_payments where item_id = v_item;
    update event_budget_items set paid_amount = v_total where id = v_item and paid_amount is distinct from v_total;
  end loop;
  return null;
end;
$$;

revoke all on function public.budget_payments_sync_paid() from public, anon, authenticated;

create trigger event_budget_payments_sync_paid
  after insert or update or delete on public.event_budget_payments
  for each row execute function public.budget_payments_sync_paid();

-- A line written with a paid amount directly — the "Платено досега" field of
-- the add form, the seed, or code from before this migration — gets that
-- amount as one payment (with the line's payment_date / paid_by, which from
-- here on are only this first payment's input). On an update that sets a
-- total different from the payments' sum, the one payment replaces the list:
-- the old single-amount model, kept so paid_amount can never disagree with
-- the payments. The app itself only ever changes payments.
create function public.budget_items_paid_to_payment()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_total numeric;
begin
  select coalesce(sum(amount), 0) into v_total from event_budget_payments where item_id = new.id;
  -- Equal: nothing to do (this is also how the recount above passes through here).
  if v_total = new.paid_amount then
    return null;
  end if;
  delete from event_budget_payments where item_id = new.id;
  if new.paid_amount > 0 then
    insert into event_budget_payments (item_id, event_id, amount, paid_on, paid_by)
    values (new.id, new.event_id, new.paid_amount, new.payment_date, nullif(left(btrim(coalesce(new.paid_by, '')), 60), ''));
  end if;
  return null;
end;
$$;

revoke all on function public.budget_items_paid_to_payment() from public, anon, authenticated;

create trigger event_budget_items_paid_insert
  after insert on public.event_budget_items
  for each row when (new.paid_amount > 0)
  execute function public.budget_items_paid_to_payment();

create trigger event_budget_items_paid_update
  after update of paid_amount on public.event_budget_items
  for each row when (new.paid_amount is distinct from old.paid_amount)
  execute function public.budget_items_paid_to_payment();
