-- The couple's choice of font and colour palette for the invitation, on top of
-- the template. NULL is "the template's own", so every invitation saved
-- before this renders exactly as it did. Only the shape is bounded here; the
-- approved ids live in lib/couple/invitation-style.ts and the API accepts
-- just those (an id retired later renders as the template's own, like an
-- unknown template_id does).
--
-- touch_updated_at() (0202) compares the whole row, so a change of either
-- column moves updated_at and a stale save of the design is refused as before.
alter table public.event_invitations
  add column font_id text,
  add column palette_id text;

alter table public.event_invitations
  add constraint event_invitations_font_id_shape check (font_id is null or font_id ~ '^[a-z0-9-]{1,32}$'),
  add constraint event_invitations_palette_id_shape check (palette_id is null or palette_id ~ '^[a-z0-9-]{1,32}$');
