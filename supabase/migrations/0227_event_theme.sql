-- The couple's colour theme for their panel, the public invitation and the
-- guest pages. NULL is "the standard for the event's type" (ivory/gold for a
-- wedding, its own for a birthday and a christening). A wedding, and every
-- other type, keeps ivory/gold; an existing birthday or christening gets its
-- new standard on the couple's panel only (invitations are not recoloured). Only the shape is bounded here; the
-- approved ids live in lib/couple/event-theme.ts and the API accepts just
-- those (an id retired later falls back to the standard, like an unknown
-- template_id does).
--
-- None of the events triggers listens to this column (the change marks, the
-- couple stamps and the entitlement checks are all column-scoped), so a colour
-- change raises no mark or notification for the venue and no audit row.
alter table public.events
  add column theme_id text;

alter table public.events
  add constraint events_theme_id_shape check (theme_id is null or theme_id ~ '^[a-z0-9-]{1,32}$');
