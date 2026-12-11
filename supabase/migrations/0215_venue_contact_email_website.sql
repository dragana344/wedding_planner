-- 0215: two optional contact fields on the venue profile, shown to the couple
-- on the closing "Благодарност" screen only when filled in.
-- contact_email: a plausible e-mail address; website: an https:// address.
-- Both are optional (null = not given) and validated again here so a bad value
-- can never be stored, whatever route wrote it.

alter table public.venues
  add column contact_email text
    check (contact_email is null or (char_length(contact_email) <= 320 and contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  add column website text
    check (website is null or (char_length(website) <= 300 and website ~* '^https://[^[:space:]/]+\.[^[:space:]/]+[^[:space:]]*$'));
