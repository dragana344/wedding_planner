-- 0206 (group E, task 2 / decision 7): a couple's support ticket goes to
-- their venue first.
--
-- support_tickets:
--   routed_to     who handles the ticket now: 'venue' (a couple's ticket
--                 the venue hasn't passed on) or 'admin' (the venue's own
--                 tickets, forwarded couple tickets, and every ticket that
--                 existed before this migration — nothing in flight leaves
--                 the admin's inbox).
--   forwarded_at / forwarded_by
--                 when and by whom (the elevated manager's name) the venue
--                 passed a couple's ticket on to the admin
--                 ("Препрати до администраторот"). After that the venue
--                 still reads and answers it.
--   venue_unread  the couple (or the admin) wrote since the venue last
--                 opened the ticket; drives the venue's Поддршка badge.
-- awaiting_admin keeps its meaning (the admin's queue): false while a
-- ticket sits with the venue, set again when it is forwarded.
--
-- A venue only ever sees its couples' tickets that are, or were, routed to
-- it: routed_to = 'venue' or forwarded_at set. A couple's ticket from before
-- this migration was written to the admin team only, so it stays
-- admin-only.
--
-- support_ticket_messages: a third author, 'venue', with the name of the
-- person who answered (author_name, set only for 'venue').
--
-- Same access pattern as 0089/0150: RLS on, no policies, service role
-- only. Erasure needs no change: erase_event_personal_data (0171 → 0183)
-- deletes the event's tickets, the thread cascades with the new columns.

begin;

alter table public.support_tickets
  add column routed_to text not null default 'admin',
  add column forwarded_at timestamptz,
  add column forwarded_by text,
  add column venue_unread boolean not null default false,
  add constraint support_tickets_routed_to_check check (routed_to in ('venue', 'admin')),
  -- The venue's own tickets always go to the admin.
  add constraint support_tickets_routed_to_venue_couple_check check (routed_to = 'admin' or submitted_by = 'couple'),
  add constraint support_tickets_forwarded_check check (
    (forwarded_at is null and forwarded_by is null)
    or (forwarded_at is not null and routed_to = 'admin' and submitted_by = 'couple'
        and forwarded_by is not null and char_length(btrim(forwarded_by)) between 1 and 100)
  );

create index support_tickets_venue_unread_idx on public.support_tickets(venue_id) where venue_unread;

alter table public.support_ticket_messages
  drop constraint support_ticket_messages_author_check,
  add column author_name text,
  add constraint support_ticket_messages_author_check check (author in ('requester', 'admin', 'venue')),
  add constraint support_ticket_messages_author_name_check check (
    (author = 'venue' and author_name is not null and char_length(btrim(author_name)) between 1 and 100)
    or (author <> 'venue' and author_name is null)
  );

commit;
