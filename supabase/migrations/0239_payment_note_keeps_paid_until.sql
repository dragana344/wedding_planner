-- 0239: editing a payment without moving its period leaves paid_until alone (T1.5).
--
-- The trigger (0205, 0208) fires on every UPDATE that names period_to, and the
-- admin's payment form always sends it. So correcting a note or an amount
-- carried paid_until forward again to the payment's old period end, over a
-- date the admin had since set by hand. An update now counts only when
-- period_to itself (or the payment's venue) changed.

begin;

create or replace function public.venue_payment_extends_paid_until()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.period_to is not distinct from old.period_to and new.venue_id is not distinct from old.venue_id then
    return null;
  end if;
  -- The old period end was what paid_until stood on: recount from what is left.
  if tg_op = 'DELETE' or (tg_op = 'UPDATE' and new.period_to < old.period_to) then
    if old.venue_id is not null then
      update venues v
      set paid_until = (select max(p.period_to) from venue_payments p where p.venue_id = old.venue_id)
      where v.id = old.venue_id and v.paid_until = old.period_to;
    end if;
  end if;
  -- A later period end carries paid_until forward, never back.
  if tg_op in ('INSERT', 'UPDATE') and new.venue_id is not null then
    update venues set paid_until = new.period_to
    where id = new.venue_id and (paid_until is null or paid_until < new.period_to);
  end if;
  return null;
end;
$$;
revoke all on function public.venue_payment_extends_paid_until() from public, anon, authenticated;

commit;
