# Authentication settings (SEC-012, AUTH-002)

Three kinds of users (see [HOSTING.md](HOSTING.md)): venue staff use Supabase Auth; couples use the app's own event credentials; guests use invitation links. This page is about Supabase Auth for venue staff. The platform admin (`admin.<domain>`) is a fourth, separate Supabase Auth identity — same Auth project, `app_metadata.role = "platform_admin"` instead of a `venue_staff` row. See [ADMIN.md](ADMIN.md) for that flow in full; the redirect URL it needs is in the table below.

## Production Supabase Auth settings

Set these in the production project (Supabase → Authentication). Local development mirrors them in `supabase/config.toml` except where noted.

| Setting | Where | Production value | Local (`config.toml`) |
|---|---|---|---|
| Site URL | URL Configuration | `https://<domain>` (canonical, INFRA-002) | `http://127.0.0.1:3000` |
| Redirect URLs | URL Configuration | `https://<domain>/reset-password`, `https://admin.<domain>/**` ([ADMIN.md](ADMIN.md)) | `http://127.0.0.1:3000/reset-password`, `http://admin.localhost:<port>/**` |
| Allow new users to sign up | Sign In / Providers (User Signups) | **Off** — public venue signup is closed; venues are created by the team (admin panel → Локали → Нов локал, [ADMIN.md](ADMIN.md)), which uses the service-role admin API and is not affected | Off (`enable_signup = false` in `[auth]` only; `[auth.email] enable_signup` stays `true` — it is the email provider switch, and off means nobody can sign in) |
| Confirm email | Sign In / Providers → Email | **On** | Off (dev convenience; flows still work without a mail round-trip) |
| Secure email change | Sign In / Providers → Email | On | On |
| Secure password change | Sign In / Providers → Email | **On** | On |
| Minimum password length | Sign In / Providers → Email | **10** | 10 |
| Leaked password protection | Sign In / Providers → Email (Pro only) | **On** once the project is on Pro. **Off now**: it is on Free (seen on 25 Dec 2026) | n/a |
| Custom SMTP | Emails → SMTP | Resend ([EMAIL.md](EMAIL.md)) | Mailpit (local) |
| Email templates | Emails → Templates | Paste `supabase/templates/*.html` + subjects from `config.toml` | Same files |
| Rate limits | Rate Limits | Emails sent/hour: 100 (after custom SMTP); sign-ups & sign-ins: defaults; token refresh: default | defaults |
| MFA | Multi-Factor | Not used: everyone signs in with the password alone ([DECISIONS.md](DECISIONS.md), 2026-12-22) | — |

The app enforces the same password minimum in the forms (`minLength={10}` on password reset) and for couple passwords in the database (migration 0034).

Leaked password protection refuses only a **new** password that is known from a leak, with its own message (`lib/auth-messages.ts`). Whoever already has one still signs in. Checked on 22 Dec 2026 against the local Auth server (v2.197.0) with the protection on.

## Venue accounts are created by the team

There is no public signup. `/signup` is a "request a demo" form that lands in the admin inbox (Пораки, `kind = 'demo'`). After the demo, the platform owner opens the venue in the admin panel, Локали → Нов локал ([ADMIN.md](ADMIN.md) "Opening a venue"): it creates the Auth user (email already confirmed) and the venue, shows the generated passwords once and emails the owner a link to set their password. On the first sign-in the owner must pick their own password (`app_metadata.must_change_password`) and accept the Terms. "Confirm email" therefore only matters for email changes.

## Password reset flow (AUTH-002)

1. `/login` → "Заборавена лозинка" calls `resetPasswordForEmail(email, { redirectTo: <origin>/reset-password })`.
2. The email (template `recovery.html`) links to Supabase's verify endpoint, which redirects to the Site URL / redirect URL with a recovery token.
3. `components/RecoveryRedirect.tsx` catches the `PASSWORD_RECOVERY` event wherever the link lands and forwards to `/reset-password`.
4. `/reset-password` sets the new password (min 10) through a Server Action (`app/reset-password/actions.ts`), then signs out every other session of that user (`signOut({ scope: "others" })`, SEC-017) and continues to `/venue`. Only a session opened from the emailed link within the last hour may do it (the token's `amr` claim, `lib/auth/recovery.ts`): an employee signed in with the venue's shared password gets a message instead of the form.
5. Recovery links are single-use and expire (Supabase default 1 hour; OTP expiry under Email settings).

**The shared login and its limit.** A signed-in employee's session can still call Supabase Auth's own "update user" endpoint directly, past our pages. That cannot be blocked while the staff share the owner's account; it is caught instead: a trigger on `auth.users` (0237) records every change of a venue login's password or email, and `lib/venue/login-alerts.ts` emails the owner (the login address, the previous one after an email change, and the venue's contact email) on the panel's next page load or from the daily cron. Closing it fully needs a personal account for the owner and tablet sessions of our own.

**Checklist to run on staging and production after every auth/SMTP change:**

- [ ] Forgot password → email arrives in Gmail and Outlook inbox (not spam), in Macedonian, from the product domain.
- [ ] Link opens `/reset-password`; new password works; old one doesn't.
- [ ] Opening the same link again fails.
- [ ] A second browser that was signed in is signed out after the change.
- [ ] Public signups are disabled: a `signUp` call from the browser with the anon key fails ("Signups not allowed").

Record the date and result here:

| Date | Environment | Result | By |
|---|---|---|---|
| — | staging | | |
| — | production | | |
