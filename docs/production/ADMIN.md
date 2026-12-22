# Admin dashboard (platform operator)

The admin dashboard (`app/admin/**`) is the platform operator's own panel — separate from venue staff (`app/venue`) and couples (`app/couple`). It lives on its own host, `admin.<domain>`, is gated by the `platform_admin` role (re-checked with the Auth server on every request; a second factor is planned, not enforced today — below), and can see and change platform-wide configuration (plans, venue/event overrides, blocking, maintenance mode) but never a venue's or couple's actual planning data.

## Who is the admin

There is one role, `platform_admin`, stored in `auth.users.app_metadata.role`. It is not a database table row — no `admin_users` table exists — so granting or revoking it is a single Supabase Auth API call. An admin account:

- Is never venue staff. Migration `0047_admin_foundation.sql`'s `venue_staff_not_platform_admin` trigger refuses inserting a `venue_staff` row for a user whose `app_metadata.role` is `platform_admin`, and `scripts/make-admin.mjs` symmetrically refuses to grant the role to an existing venue-staff account. Use a separate email address.
- Signs in with email, password and a code from an authenticator app (below).
- Must pick their own password on the first sign-in (below).

### Creating an admin

Run this once per admin, from your own machine, against the production env file — **never commit that file, never paste its contents in chat**:

```bash
node --env-file=<prod env> scripts/make-admin.mjs <email>
```

- If the email doesn't exist yet, it creates the Auth user with `app_metadata.role = "platform_admin"`.
- If the email already has an account (and isn't venue staff), it gives that account the role **and a new password in the same call**, which also ends its sessions. Whoever opened the account earlier can no longer get in.
- Either way it prints a one-time password once, sets `must_change_password` (below) and emails a set-password link (via `resetPasswordForEmail`; the link lands on `$NEXT_PUBLIC_SITE_URL/reset-password` when that variable is set, else on Supabase's Site URL). When the email cannot be sent it says so; the one-time password is enough to sign in.
- Refuses (exit 1) if the email belongs to venue staff, or to an account that is already an admin (nothing is changed).

After running it, sign in at `https://admin.<domain>/login`.

## Opening a venue

Public signup is closed. `/signup` is a "request a demo" form; each request shows up in **Пораки и барања** as "Барање за демо" (source Јавна форма, `contact_submissions.kind = 'demo'`). After the demo, open the venue in the admin panel:

1. **Локали → + Нов локал.** Fill in the venue name, the owner's name, the owner's email (this becomes the venue's sign-in email), an optional phone, and the plan (the default plan is preselected). **Отвори локал.**
2. The panel shows two generated passwords **once**, each with a copy button: the **sign-in password** (email + password at `/login`) and the **owner's password** (the owner's manager login, used for Поставки and to accept the terms). Send both to the owner. They are not shown again; if lost, use "Испрати линк за нова лозинка" in the venue page's "Најава на локалот" panel (sign-in password by email; the panel says whether the email went out) or "Ресетирај" for the owner's password (typed in).
3. An email with a "set your password" link also goes to the owner. If email isn't set up yet this simply doesn't arrive; creating the venue still works and the panel says whether it was sent.
4. **First sign-in** (the owner): the panel first asks for a new sign-in password of their own (at least 10 characters) — the generated one is only for that first sign-in. If the owner uses the emailed link instead, the password they set there counts as the new one.
5. **Terms:** next, the screen "Услови за користење" links to `/terms`, `/privacy` and `/dpa`. The owner enters the owner's password, ticks the box and clicks **Прифаќам**. This records `venues.terms_version` (= `LEGAL_VERSION`) and `terms_accepted_at`, plus an audit row `venue_terms_accepted`. Anyone else signed in on the venue's shared login sees the same screen and is told the owner has to accept. The same screen comes back for every venue whenever `LEGAL_VERSION` changes.
6. The dashboard then opens with the **onboarding tour** (only after the venue's first-ever acceptance).

Under the hood (`venueActionCore.create`, `lib/admin/venue-actions-core.ts`): the service-role admin API creates the Auth user (email already confirmed, `app_metadata.must_change_password = true`), then `provision_venue` (0175) creates the venue on the chosen plan, its staff row and the owner manager login in one transaction. If provisioning fails the Auth user is deleted again. An email that already has an account is refused with "Веќе постои сметка со оваа е-пошта.". Audited as `venue_created_by_admin` (details: plan id, whether the email was sent — never the email or names). The venue side lives in `lib/venue/onboarding.ts`, `app/venue/layout.tsx`, `POST /api/venue/first-login` and `POST /api/venue/terms`. It all uses the service-role admin API, so it works with public signups off.

**Production Supabase must have public signups disabled:** Authentication → Sign In / Providers → **Allow new users to sign up: Off**. Leave the **Email provider enabled**: switching it off stops every email + password login, venue staff and admins included. Otherwise anyone with the public anon key could still create an Auth user directly against Supabase, bypassing the closed `/signup` page. Locally this is `enable_signup = false` under `[auth]` in `supabase/config.toml`; `[auth.email] enable_signup` must stay `true`.

## Sign-in, first password and the second step

`lib/admin/guard.ts`'s `checkAdmin`/`requireAdmin` re-confirm `app_metadata.role === "platform_admin"` against the Auth server on every call — never trusted from a cached cookie. Every admin page, read and action also needs a session that passed the second step (`aal2`): the 6-digit code from an authenticator app. Without it a page goes to `/admin/two-factor` and everything else is refused.

**Login flow** (`components/admin/AdminLogin.tsx`): `/admin/login` — email + password, then `/admin`. Someone already signed in is sent on from `/admin/login`.

**Second step** (`/admin/two-factor`, `components/admin/AdminTwoFactor.tsx`): an admin without an authenticator app scans a QR code (or types the key) on the first sign-in, then enters the code; from then on every new sign-in asks for the code. Needs Supabase → Authentication → Multi-Factor → **TOTP: enabled** (the default).
- *Lost phone:* Supabase → Authentication → Users → the admin → **MFA factors** → delete the factor (verify who is asking first). The next sign-in sets up a new app.
- *TOTP switched off for the whole project:* nobody can finish the second step. Switch it back on, or set `ADMIN_MFA_REQUIRED=0` in Vercel and redeploy until it is.

**Forgotten password:** asked for at `admin.<domain>`, the emailed link comes back to `admin.<domain>/reset-password` (`proxy.ts` serves that page and `/auth/confirm` on the admin host as they are). A link sent by another admin opens on the main site; after saving, the admin signs in at `admin.<domain>`. An account with an authenticator app enters its code before the new password.

**First password (group E).** An admin added from **Администратори → Додади администратор** or with `scripts/make-admin.mjs` gets a one-time password (shown once to whoever added them) and `app_metadata.must_change_password = true` — the same flag a newly opened venue's sign-in carries. While it is set, `requireAdmin` sends every admin page to `/admin/first-password` ("Поставете нова лозинка") and refuses every admin action and read; that page sets the admin's own password, clears the flag (`admin_first_password_set` in the audit log) and ends the account's other sessions.

## `admin.<domain>` setup

The admin panel is **not** a separate Vercel project or deployment — it's the same Next.js app, routed by host in `proxy.ts` (`lib/admin/host.ts`'s `isAdminHost`, `/^admin\.[^.]/i`):

- Requests to `admin.<domain>/**` are rewritten to `/admin/**` internally (so `admin.<domain>/plans` serves `app/admin/(panel)/plans/page.tsx`).
- Requests to the **main** host's `/admin` or `/admin/**` get a plain 404 — the admin UI is unreachable from the main domain, by path or otherwise.

Setup steps (see `SETUP.md`'s "Админ поддомен" step and `DOMAIN.md`):
1. **Vercel** → the same project → Settings → Domains → add `admin.<domain>` (a second domain on the same project, not a new project).
2. **DNS**: a `CNAME admin → cname.vercel-dns.com` record (or whatever Vercel's domain screen shows for it) — the apex/`www` CNAME does not cover a third subdomain automatically.
3. **Supabase** → Authentication → URL Configuration → **Redirect URLs**: add `https://admin.<domain>/**`, alongside the existing venue-staff redirect URLs (`AUTH.md`). Locally this is `http://admin.localhost:<port>/**` — E2E covers this against `http://admin.localhost:${E2E_PORT}`, and `*.localhost` resolves to loopback without any `/etc/hosts` entry.

The admin panel uses the same `NEXT_PUBLIC_SUPABASE_URL`/keys as the rest of the app. Its only variable of its own is the optional `ADMIN_MFA_REQUIRED` (above).

**Host-routing trust assumption.** `proxy.ts` identifies the admin host from `x-forwarded-host` (falling back to `host`) rather than `host` alone — needed so the routing decision survives Next's own internal re-dispatch of a rewritten request (see the comment in `proxy.ts`). That means it trusts `x-forwarded-host` outright. Safe on Vercel, which sets/overwrites that header itself at the edge before the app ever sees it. **Not** safe for a bare `next start` exposed directly to the internet with nothing in front of it: a request to the *main* host carrying its own `x-forwarded-host: admin.<domain>` header would be routed to the admin pages' internals. This is a routing quirk, not an authentication bypass — `requireAdmin()` (the `platform_admin` role, re-checked against the Auth server) still gates every admin page and Server Action regardless of how the request got routed there — but it does mean this app must always sit behind a proxy that controls `x-forwarded-host` (Vercel; or, self-hosted, a reverse proxy configured to strip/overwrite client-supplied forwarding headers before they reach `next start`).

## What the admin can and cannot see (D2)

The admin dashboard is platform operations, not a backdoor into couples' or guests' private planning data. Enforced two ways:

1. **By code convention**, checked by `tests/security/admin-static.test.ts` (reads the source): `app/admin/**` and `lib/admin/**` never reference guest/couple planning tables — `event_guests`, `event_notes`, `event_budget_items`, `event_checklist_items`, `event_checklist_subtasks`, `event_agenda_items`, `event_locations`, `event_invitations`, `event_guest_menu_counts`, `couple_sessions`, `event_credentials` (except through the `admin_unlock_couple_login`/`admin_sign_out_user`/couple-password-regenerate RPCs, which never read their contents) — and never select `reservations.guest_name/phone/email/note` or `events.contact_email/contact_email_2/contact_phone`.
   (`event_custom_menu_items` and `event_menu_item_quantities` were on this list until they were removed in migration 0122.)
2. **By what's actually exposed**: `lib/admin/queries.ts` reads venues, events (date/status/couple name — not guest data), plans/entitlements, `audit_log`, `platform_settings`, and `contact_submissions` — never a couple's guest list, budget, checklist, notes, agenda, locations, custom menu, invitation content, or login credentials.

What the admin **can** do: rename a venue, change its plan, add per-venue or per-event feature overrides (with a free-text note — see below), block/unblock a venue, reset a staff member's password or remove their MFA or sign them out, unlock a couple's login lockout (this also clears the lockout of the event's co-organizer logins, migration 0084) or regenerate their password (the password itself, never seen or read back — see `EventAdminPanels.tsx`'s `CoupleAccessPanel`), read/triage contact-form submissions, flip maintenance mode, and read the audit log.

## Admin tools on a venue and the admins page (group E)

- **Погледни како локалот** (`/admin/venues/<id>/inspect`, `lib/admin/inspect.ts`): a read-only look at one venue — overview counts, plan and restriction level, events (paged, upcoming first: date, times, halls, status, couple names, guest numbers), reservations as totals per day, halls and table types, menus, managers' names, a settings summary. No form or button; it never signs in as the venue or creates a venue session or token. It never shows a guest list, guest names, allergies, a couple's contact details or who booked a reservation: the totals that come from those tables (final guest number, reservations per day, storage) come already summed from migration 0207's service-role functions (`admin_event_guest_numbers`, `admin_venue_reservation_days`, `admin_venue_storage`). Every view is audited (`admin_inspected_venue`).
- **Простор** panel on the venue page (`lib/admin/storage.ts`): album photos/videos, greeting videos and invitation photos, bytes and counts, plus the events using the most; and, on their own lines, the venue's own files — logo, event showcase photos, menu item photos and unconfirmed uploads still in `pending/` folders (0208, `admin_venue_storage_extra`). The venue list (Локали) shows each venue's total in a **Простор** column (one call per page, `admin_venues_storage_totals`; "—" if it can't be read).
- **Најава на локалот** panel (`lib/admin/venue-login-core.ts`): change the venue's sign-in email (service-role admin API, confirmed at once; refused when another account uses the address or when the venue has several logins; afterwards the login is signed out everywhere — `admin_sign_out_user`, within an hour for an already-issued token — and the confirm box says so), and send the set-password link — the panel says whether the email actually went out. This is the only sign-in password reset on the venue page.
- **Барања за поддршка** panel: the venue's own and its couples' tickets, linking to the inbox thread.
- **Администратори** (`/admin/admins`, `lib/admin/admin-users-core.ts`): lists the admins; adding one (email typed twice) creates the Auth user with the role — or gives the role to an existing account that has none and is not a venue login — and shows a one-time password once, plus the set-password email attempt. The new admin must set their own password at the first sign-in (`/admin/first-password`, see "Sign-in, first password and 2FA"). Removing one clears the role and ends their sessions; nobody can remove themselves or the last admin. `scripts/make-admin.mjs` still works for the very first admin.

## Plans and entitlements

### The model

- **`plans`**: a named tier (`Стандарден`, `START`, `PREMIUM`, `PREMIUM+`, `ULTRA`, or any admin-created custom plan). Exactly one plan has `is_default = true` at a time (`plans_single_default` unique index) — every new venue starts there (`provision_venue`, 0048). `Стандарден` is the seeded default: every one of the 26 features on, no limits, except `storage_gb = 5` and `photo_retention_days = 15` — this is the pre-existing behaviour for every venue that predates entitlements, and it must never change.
- **`plan_features`**: one row per `(plan_id, feature_key)` — the plan's own catalogue of all 26 features, each `enabled` plus an optional `limit_value` for the three limit-kind features (`max_guests`, `max_rooms`, `max_active_events`) and the two capacity-kind ones (`storage_gb`, `photo_retention_days`) and `co_organizers`.
- **`venue_feature_overrides`** / **`event_feature_overrides`**: sparse, admin-only exceptions on top of a venue's or a single event's plan — `enabled` (nullable: `null` means "inherit from the plan"), `limit_override` + `limit_value`, and a free-text `note` (see below).

### Resolution order (D7)

`effective_features(venue_id, event_id)` (migration `0048_plans_and_entitlements.sql`) resolves each of the 26 keys in this order, first match wins:

**event override → venue override → plan → locked.**

This is actually **two independent chains**, not one — `enabled` and `limit` each resolve down their own override levels, regardless of which level supplied the other:

- **`enabled`**: `coalesce(event_override.enabled, venue_override.enabled, plan_feature.enabled, false)`.
- **`limit`** (raw, before the disabled→0 rule below): the first level whose `limit_override = true` wins — `event_override` (if `limit_override`), else `venue_override` (if `limit_override`), else the plan's own `limit_value`, else `0`. A level can set `enabled` without touching the limit at all (`limit_override = false`, the default), in which case the limit falls through to the next level exactly as if that level hadn't set `enabled` either — e.g. a venue override can turn a feature on while a plan-level or event-level limit still applies untouched.

**Disabled always means limit = 0, never "unlimited".** The final projection forces `limit_value` to `0` whenever the resolved `enabled` is `false`, regardless of what raw number a stale override or plan row happens to carry — a disabled `max_guests` can never be misread as unlimited.

**Deletes are never gated (D7).** The enforcement triggers (`0049_entitlement_enforcement.sql`) attach only to `INSERT`/relevant `UPDATE`, never `DELETE` — a venue whose plan changed to lock a feature it already used keeps that existing data fully readable and removable; only *new* writes are refused. Likewise, an `UPDATE` whose only effect is nulling out already-set columns (erasure sweeps, `ON DELETE SET NULL` cascades) always passes, even on a locked feature — otherwise a locked plan could permanently wedge the privacy retention sweep or a routine FK cascade.

**Where the capacity limits take effect** (S1 follow-ups): `storage_gb` is the guests' album quota per event (GB × 1024³, null = unlimited, shown as „Неограничено“ on the couple's storage meter; uploads fail closed if the entitlements can't be read). `photo_retention_days` is how long the album is kept after the event (purged only when enabled with a positive limit; disabled, null or 0 = forever); the sweep runs only once the owner sets `MEDIA_RETENTION_ENABLED=true` (`RETENTION.md`). `co_organizers` caps the event's co-organizer logins (trigger 0083, „Достигнат е лимитот од {n} дополнителни организатори.“). `max_video_seconds` (0151, limit-kind, every seeded plan 30, new plans 30) is the longest video a guest may send — in the shared album and in a greeting alike: null = no length limit, disabled or 0 = no videos (the album then takes photos only). The length is measured in the guest's browser; the server still caps every video at 500 MB (0155). `reminders`, `personal_invite_links`, `photo_album`, `guest_greetings` and `video_greetings` also gate the reminders cron, the guests' public album routes (`/api/e/<token>/…`: photos and videos) and the invitation's greeting routes (`/api/invite/<slug>/greetings…`), with 403 and the locked message, not only the couple's pages. Staff password-reset emails (Venues — staff support) link to `/reset-password` on `NEXT_PUBLIC_SITE_URL` (else the request's Host via `lib/origin.ts`, with a leading `admin.` removed so the link never lands on the admin host), so that URL must be in Supabase's Redirect URLs.

**On the couple API** (`lib/api/handler.ts`'s `withCoupleEvent`, `HandlerOptions.feature`): only `POST`/`PUT`/`PATCH` on a gated route check the feature; `GET` and `DELETE` always pass. A locked mutation answers `403 { error: "Оваа функција не е вклучена во вашиот пакет." }` — checked **after** the request body passes its own Zod schema, so a malformed body still 400s first.

**Override notes may contain business terms** ("waived per contract", "negotiated with owner") **but never personal data** — they are the admin's own justification, not authored by or belonging to the venue/couple, and are excluded from the venue's own privacy data export (`DATA-MAP.md` §2.14).

### `is_public`

`plans.is_public` (migration `0052_plans_is_public.sql`) controls whether a plan appears on the public `/couple/packages` pricing page — **not** whether it's usable. It defaults to `false`: the seeded default plan and any admin-created custom/negotiated plan stay hidden unless an admin explicitly opts one in (`PlanAdminPanels`'s "Прикажи на страницата Пакети" checkbox). Only the four pricing-slide packages (`START`, `PREMIUM`, `PREMIUM+`, `ULTRA`, seeded in `0051_seed_packages.sql`) are public out of the box. This exists so a one-off negotiated plan, or a test fixture, never leaks to couples just because a `plans` row exists.

**Payments are manual (group E decision 1, migration 0205).** There is no payment processor. Each venue has a billing period (`venues.billing_period`, monthly/yearly), a paid-until date (`venues.paid_until`) and a payment history (`venue_payments`: received on, amount in denars, period covered, note ≤ 200, the recording admin). The admin records payments on the venue's page (Плаќање card); a payment whose period ends after `paid_until` moves it there, and when the payment `paid_until` stands on is edited to end earlier or deleted, `paid_until` goes back to the latest period end of the payments left (none left: no date) — trigger `venue_payment_extends_paid_until`, 0208. A date the admin set by hand that is no payment's end stays. The settings form sends "Платено до" only when the admin changed it there, so saving the billing period never writes back a stale date. **Payments outlive the venue** (accounting, 0208): deleting a venue keeps its payments with the venue's name, listed on the admin home as "Плаќања од избришани локали". Status: Платено / Наскоро истекува (paid until within 7 days) / Задоцнето (passed) / Нема евидентирано плаќање (no date yet, never overdue). The admin home lists "Задоцнето" and "Наскоро истекува", and the Локали nav item shows the overdue count. **Nothing happens to an overdue venue by itself** — the admin picks a restriction level (below).

## Restriction levels (D8, group E decision 4)

`venues.restriction` (`none` / `warning` / `read_only` / `blocked`), `restriction_reason` (the venue sees it — the form says "Причината ја гледа локалот"; required for read-only and blocked) and `restricted_at`, set on the venue's page (Ограничување; read-only and blocked ask first). `restriction` is the source of truth; `blocked_at` / `blocked_reason` are kept as a mirror by the `venues_sync_restriction` trigger (a write to only those old columns moves `restriction` too). Admin-only — `venues_protect_admin_columns` refuses a change to any of these (and to the billing columns) from an `authenticated`/`anon` session.

- **Предупредување:** a banner on every venue page (the reason, or "Плаќањето доцни — контактирајте нè."). Everything works.
- **Само за читање:** staff see everything and can export, but every change is refused with "Сметката е само за читање — контактирајте нè.": `/api/venue` writes by the gate in `lib/api/handler.ts` → `lib/venue/restriction-gate.ts` (`my_venue_restriction()`; the kept paths are listed in `lib/venue/restriction.ts`: support, export, erasing an event's personal data on request (account deletion stays refused), a couple's new password, manager sign-in/out and password, first login, terms, "seen" markers, the space check; and, by body, seating's view-only "initialize" that opens a room's plan), and the browser's own remaining writes (a new booking and its tables, menu item photos) by RLS (`is_venue_writable_for`). The venue's couples sign in, but their panel is read-only too (`x-couple-venue-read-only` from `proxy.ts`, refused in `withCoupleEvent` like the "memories" period, with the same exceptions; banner "Локалот е привремено во режим само за читање.").
- **Блокирано:** staff see no data (`is_venue_staff_for` requires `restriction <> 'blocked'`) and get `BlockedScreen`, which keeps the owner's data export (owner password) and the whole support area (own tickets, and the couples' tickets after a manager sign-in). Couples' logins and sessions are refused; the login says "Пристапот на локалот е привремено оневозможен. Вашата покана и одговорите на гостите и понатаму работат."
- **Guests are unaffected at every level.** Invitation links, RSVPs, greetings and album uploads never check the level.
- **Staff cannot change their own level, plan or billing.**

## Maintenance mode

Two independent switches, both read in `proxy.ts` before any route runs (except the admin host itself, which never reaches this check, and `/api/health`, which always reports the real state):

- **`MAINTENANCE_MODE=1`** env var — instant, requires a redeploy/restart to change.
- **The DB flag**, `platform_settings.maintenance_mode` (migration `0050_contact_status_and_settings.sql`), flipped from the admin **Систем** page (`components/admin/MaintenanceToggle.tsx`) — takes effect **within 30 seconds**, not instantly. `lib/platform-settings.ts` keeps a per-instance in-memory cache with a 30s TTL (`TTL_MS`); `proxy.ts` reads it synchronously (`peekMaintenanceMode()`, never awaited on the hot path) and kicks off a background refresh via `event.waitUntil` when the cache is stale. Because `proxy.ts` and the admin Server Actions are separate deployed function instances, a toggle from one admin panel instance doesn't push to every proxy instance — each one picks it up on its own next stale read, so different visitors can see the old and new state for up to ~30s after a change.

Either switch on: everyone gets a 503 maintenance page (API callers a JSON 503), except a team member who opens any URL once with `?maintenance_bypass=<MAINTENANCE_BYPASS_TOKEN>` to get a bypass cookie.

## Audit log

Every admin mutation is recorded to the shared, append-only `audit_log` table (migration `0042`, `actor_type = 'admin'`, `actor_id` = the admin's `auth.users.id`) via `lib/admin/actions.ts`'s `adminAction` wrapper (guard → validate → run → audit — every admin Server Action goes through it; `tests/security/admin-static.test.ts` enforces the shape). Visible on the admin **Audit log** page (`/admin/audit`) and the last 20 on the overview page.

Every `admin_*` action currently recorded (from `lib/admin/*-actions-core.ts`):

| Action | From |
|---|---|
| `venue_created_by_admin` | Venues — Нов локал (details `{plan_id, email_sent}`; targetId = the new Auth user) |
| `admin_venue_renamed` | Venues — rename |
| `admin_venue_plan_changed` | Venues — change plan |
| `admin_venue_override_saved` | Venues — feature override |
| `admin_staff_password_reset_sent` | Venues — staff support |
| `admin_staff_mfa_removed` | Venues — staff support |
| `admin_staff_signed_out` | Venues — staff support |
| `admin_venue_restriction_changed` | Venues — restriction level (details `{from, to, reason_length}`; before 0205: `admin_venue_blocked` / `admin_venue_unblocked`) |
| `admin_venue_billing_updated` | Venues — billing period / paid-until date (details `{period_from, period_to, paid_until_from, paid_until_to}`) |
| `admin_venue_payment_added` / `_updated` / `_deleted` | Venues — a recorded payment (details: amount, received_on, period_from, period_to, note_length) |
| `venue_deletion_scheduled` | Venues — schedule deletion (15 days later, 0172) |
| `venue_deletion_cancelled` | Venues — cancel a scheduled deletion |
| `admin_venue_deleted` | Venues — delete now (only once a deletion is scheduled; details `{venue_id, immediate: true}`) |
| `admin_event_updated` | Events — edit date/times/status |
| `admin_event_override_saved` | Events — feature override |
| `admin_couple_login_unlocked` | Events — unlock couple login (the couple's and every co-organizer login of the event) |
| `admin_couple_password_regenerated` | Events — regenerate couple password |
| `admin_organizer_password_reset` | Events: new password for one organizer's own login (the panel shows their name and username, never the e-mail or phone) |
| `admin_plan_created` | Plans — create |
| `admin_plan_updated` | Plans — edit name/description/order/visibility |
| `admin_plan_features_saved` | Plans — feature/limit editor |
| `admin_plan_made_default` | Plans — make default |
| `admin_plan_deleted` | Plans — delete |
| `admin_message_status` | Пораки и барања — public message: change status (new / in_progress / done) |
| `admin_message_deleted` | Пораки и барања — public message: delete |
| `admin_support_ticket_status` | Пораки и барања — venue/couple ticket: change status |
| `admin_support_ticket_reply` | Пораки и барања — venue/couple ticket: reply in the thread (any ticket, also a couple's ticket still with its venue — 0206: a couple's ticket goes to the venue first; the inbox marks each ticket кај локалот / препратено / до админ and filters by it; a forwarded one counts as new; a couple's ticket left unanswered at its venue for over 3 Skopje days is listed under "Чека кај локалот > 3 дена" and counted in the badge, 0208; a venue with no manager login sends couples' tickets straight to the admin) |
| `admin_task_created` | Тикети за поддршка — send a task to one admin or to every admin |
| `admin_task_status` | Тикети за поддршка — the receiver moves the task to Во тек / Решено |
| `admin_task_comment` | Тикети за поддршка — comment on a task |
| `admin_task_deleted` | Тикети за поддршка — any admin deletes a task |
| `admin_maintenance_on` | System — turn maintenance mode on |
| `admin_maintenance_off` | System — turn maintenance mode off |
| `admin_inspected_venue` | Venues — "Погледни како локалот", every view (details `{section}` only) |
| `admin_venue_login_email_changed` | Venues — Најава на локалот: change the sign-in email (details `{old_domain, new_domain}`; targetId = the Auth user) |
| `admin_venue_login_reset_link` | Venues — Најава на локалот: send the set-password link (details `{email_sent}`) |
| `admin_user_added` | Администратори — add an admin (details `{email_domain, email_sent, existing_account}`) |
| `admin_user_removed` | Администратори — remove an admin (details `{email_domain}`) |
| `admin_first_password_set` | `/admin/first-password` — an admin added from the panel set their own password (targetId = the admin) |

(Re-grep `"admin_` under `lib/admin/*-core.ts` if this list needs to be regenerated after future work — it's exhaustive as of Session 1/task 4.3. A plain `action: "admin_` grep misses `admin_maintenance_on`/`admin_maintenance_off`: `lib/admin/message-actions-core.ts`'s `setMaintenance` picks the action name with a ternary — `action: i.enabled ? "admin_maintenance_on" : "admin_maintenance_off"` — so the literal substring `action: "admin_` never appears for that line.)
