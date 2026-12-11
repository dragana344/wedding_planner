-- 0221: 0220 added a NOT VALID check that every new organizer row has an e-mail.
-- The e-mail stays REQUIRED where organizers are made (create_event_organizer,
-- the API schemas and the screens), but a table-level check also refuses rows
-- that other code (and organizers from before the rule) legitimately have
-- without one - e.g. the reminder heads-up skips an organizer with no e-mail.
-- So the table check goes; the rule lives in the functions and schemas.

alter table public.event_co_organizers drop constraint if exists event_organizers_email_required;
