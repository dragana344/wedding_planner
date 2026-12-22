# Email (INFRA-006, INFRA-008, OBS-005)

Provider: **Resend**, on a verified sending subdomain, e.g. `mail.<domain>`. Two senders use it:

1. **Supabase Auth** (confirmation, password reset, email change) via Resend's SMTP.
2. **The app** via Resend's HTTP API (`lib/email.ts`):
   - contact-form notifications to the team (OBS-005);
   - guest invitations sent by the couple, each with the guest's personal link (A9, `lib/couple/invitation-sending.ts`);
   - the guests' reminder, by default 15 days before at 10:00 Skopje, sent by the cron `/api/cron/reminders` (one run in every hour from 7 to 20 UTC; a reminder goes out at the first run at or after its time) (A10, `lib/couple/reminders.ts`);
   - a heads-up to the couple 2-3 days before that reminder goes out (`lib/couple/reminder-heads-up.ts`, same cron, 0216): "the reminder goes out on DD.MM.YYYY at HH:MM; do nothing and it is sent, or move/switch it off" with a link to `/couple/guests#reminder`. Resend only; one email per send time (stamped in `event_reminders.heads_up_emailed_for`), so a new time gets a new email. The first run inside the three days sends it, so the heads-up lands 60-72 hours ahead;
     The email goes to the couple's contact email and to every full-access organizer with an email (0217), each address once, one email per recipient;
   - a second reminder (0219): if the event's date moves after the guests' reminder was already sent and the event is still ahead, the reminder is put on hold (`date_change_note = 'moved_after_sent'`) and the couple is told on the Гости page and in the notifications. Nothing goes out by itself: the couple presses "Прати сега" (`POST /api/couple/reminder/send-now`, goes out on the next cron run, by tomorrow at the latest) or chooses a time. Guests who said yes/maybe are then emailed again with the new date (their `reminder_sent_at` is cleared), and `sent_count` adds up. "Прати сега" also sends a reminder that was held because the date moved too close (`too_close`). It is offered only while the event is strictly in the future: on the event's day (Skopje) the notice is not shown and `sendReminderNow` refuses ("Настанот е веќе денес — потсетник повеќе нема смисла."). Co-organizers with side access have the same rights as full ones for "Прати сега" and moving the time;
   - delivery per guest and a new reminder when the details change (0223): every guest has `reminder_sent_at` (when), `reminder_sent_for` (a fingerprint of what the reminder said: occasion, couple names, date, venue, whether a menu choice is asked; `lib/couple/reminder-fingerprint.ts`) and `reminder_failed_at` (when the last send to them failed, cleared on success; shown to the couple on the Гости page). The cron sends to guests who said yes/maybe, have an email, and have not been reminded or hold a different fingerprint than the current one; guests reminded before 0223 have no fingerprint and are never treated as out of date. So a retry after a partial failure reaches everyone again if the date or other details changed between attempts. After the reminder is `sent`, if other details change (not the date, which uses the hold above) while the event is ahead and someone holds a different fingerprint, the couple is told "Податоците во потсетникот се променети откако беше испратен" and "Прати сега" schedules a new send to exactly those guests (their stamps are kept; the fingerprint picks them). "Прати сега", saving a time and "Остави како што е" run as single SQL functions (`reminder_send_now`, `reminder_save`, `reminder_confirm`), so two clicks, or a click racing the cron, never bring a sending/sent reminder back to scheduled or clear the guests' stamps twice;
   - a note to the couple when a guest changes an earlier answer (A11, `lib/couple/rsvp.ts`).

   Guest emails use Reply-To = the couple's contact email, and links point at `NEXT_PUBLIC_SITE_URL` (see SECRETS.md).

## One-time setup

1. Resend → Domains → Add `mail.<domain>`, region EU. That is only where mail is sent from: Resend stores the data in the United States, as the privacy policy says.
2. Add the DNS records Resend shows: SPF (TXT), DKIM (TXT/CNAME), and the MX/return-path record. Wait for *Verified*.
3. DMARC on the apex: TXT `_dmarc.<domain>` = `v=DMARC1; p=none; rua=mailto:dmarc@<domain>; fo=1`. After 2–4 weeks of clean reports move to `p=quarantine`.
4. Resend → API Keys → create **two** keys, both *Sending access* restricted to `mail.<domain>`:
   - `supabase-smtp` → Supabase → Authentication → Emails → SMTP: host `smtp.resend.com`, port `465`, user `resend`, password = key, sender `no-reply@mail.<domain>`, sender name `КАДЕ СУМ?`.
   - `app` → Vercel env `RESEND_API_KEY` (Production, Sensitive).
5. Vercel env (Production): `EMAIL_FROM` = `КАДЕ СУМ? <no-reply@mail.<domain>>`, `CONTACT_NOTIFY_EMAIL` = the team inbox.
6. Supabase → Authentication → Rate Limits → emails per hour: 100.
7. Supabase → Authentication → Emails → Templates: for Confirm signup, Reset password and Change email address paste the HTML from `supabase/templates/` and the subject from `supabase/config.toml` (`[auth.email.template.*]`).

## Verify

- Trigger a password reset for a Gmail and an Outlook test account. Both land in the inbox; "Show original" shows `spf=pass`, `dkim=pass`, `dmarc=pass`.
- mail-tester.com score ≥ 9/10.
- Submit the marketing contact form; the team inbox receives "Нова порака од контакт формата: …" with Reply-To set to the sender.

## Behaviour when email is down

- Auth emails: Supabase returns an error to the form; the user can retry.
- Contact form: the message is stored first; a failed notification is logged (`contact_notification_failed`) and the visitor still sees success.
- Invitations: a failed email is counted as failed in the couple's result and the guest stays "not sent" (`invitation_email_failed`). Each guest is marked as soon as their email leaves, so a sending that is cut off is simply pressed again: guests who already have the invitation are left alone (only "Прати повторно" on one guest sends it again), and an email that left without being marked (`invitation_mark_failed`) carries the same Resend `Idempotency-Key` and is not delivered twice within 24 hours. The screen sends a long list 50 guests at a time. One event may send 1000 invitation emails a day (`invitationEmail` in `lib/security/rate-limit.ts`); over that the request is refused with 429, and with 503 when the counter cannot be read.
- Many emails at once (`lib/email-run.ts`): Resend takes 10 requests a second for the whole account and answers 429 over that. The reminders leave in groups of 5, at most 5 a second, so the app's other emails still get through; on a 429 both the reminders and the invitations wait as long as Resend asks and try the same email again (4 tries). The three cron routes ask for the full 300 seconds; the reminders stop starting new emails a minute before the end, and stop at once when the account's daily or monthly emails are used up. Events and guests not reached stay due and go out on the next run (`reminders_postponed` in the log says how many events were not started). One run fits about 1200 reminders.
- Reminders: each guest is stamped when their email goes out, so a failed or interrupted run never emails anyone twice; guests whose email failed are logged (`reminder_email_failed`) and marked with `reminder_failed_at`. With email not configured the cron does nothing and the reminder goes out once it is; the couple's guest page lists the guests to remind by WhatsApp/Viber meanwhile.
- Changed answers: the guest's answer is saved first; a failed note to the couple is logged (`rsvp_change_email_failed`).
- Reminder heads-up to the couple: sent only with Resend configured (without it nothing is stamped, so it comes once email is on, if the window is still open; the same notice also shows on the couple's notifications page). A failed email is logged (`reminder_heads_up_email_failed`) and the stamp is cleared, so the next daily run retries while the reminder is still ahead. With several recipients the stamp stays if at least one email went out and is cleared only if all of them failed (a recipient whose email failed while another succeeded is not retried). An event with no recipient (no contact email, no full-access organizer with an email) is only stamped. A failure in the heads-up never stops the guests' reminder from going out.
