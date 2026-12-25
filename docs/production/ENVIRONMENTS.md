# Environments (REL-002)

| | Production | Preview (staging) | Local dev | Tests |
|---|---|---|---|---|
| App | Vercel Production, deployed by `deploy.yml` from `main` | Vercel Preview per branch/PR (Git integration) | `npm run dev` | Vitest |
| Supabase | `kade-sum` (`vltzigldrqcvkxwylzbx`, eu-west-1) | `wedding-planner-staging` (eu-west-1), once it has its keys | `wedding-planner-staging`, or local Docker (`npx supabase start`) | Local Docker only (enforced) |
| Keys | Production keys, only in Vercel Production env | None yet (see below) | Staging/local keys in `.env.local` | Generated `.env.test.local` |
| Real personal data | Yes | Never (DATA-010) | Never | Never |

## Validation at build and boot

`next.config.mjs` calls `assertRequiredEnv()` (`lib/required-env.mjs`) when Next builds, starts, or runs the dev server. A missing `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` or `SUPABASE_SERVICE_ROLE_KEY` fails with the variable's name. On Vercel the Supabase URL must be `https` and not localhost, and the public key must not equal the service key.

## The staging project

`wedding-planner-staging` (Supabase, `eu-west-1`) exists since 2026-12-23. It holds only the invented data from `supabase/seed.sql` and sits in its own Free organization, apart from production: once production's organization is paid, every further project in it costs money.

**On a new computer, and after every new migration** (Node 22):

1. Supabase → `wedding-planner-staging` → **Connect** → Session pooler: copy the address.
2. `node scripts/setup-staging.mjs "<address>"`. It asks for the database password and the two API keys (Settings → API Keys) and checks each one against that project. Then it applies the missing migrations and the seed, signs in with the demo login, and only at the end writes a fresh `.env.local` with the three staging values. Nothing else of the old file stays.
3. `npm run dev`. The demo logins are below; the first venue sign-in asks for the Terms and the owner's password from the seed.

The script refuses the production project, and any project that holds venues but not the demo one (a restored backup). Do not use `npx supabase link` for staging: the link stays behind, and the next `db push` from that computer goes to the wrong project.

- An admin on staging: `node --env-file=.env.local scripts/make-admin.mjs <email>`.
- Supabase pauses a Free project after a week with little use and warns by mail first. **Resume project** in the dashboard brings it back with its data.
- If it is ever deleted: a new project with the same name in the same organization and region, then the steps above.

**Before previews get the staging keys** (they have none since 2026-12-22, so a preview build stops with the missing variable's name):

- The demo logins are public, because this repository is. Previews must stay behind Vercel's own sign-in (Settings → Deployment Protection).
- A new project lets anyone sign up. Set sign-ups and the password length as in [AUTH.md](AUTH.md).
- Auth → URL configuration: Site URL = a preview URL, redirect `https://*-godevlab-productions-projects.vercel.app/**`.
- Then the three Supabase variables for **Preview** in Vercel, the secret key as Secret.

## Production personal data stays in production (DATA-010)

- **Never** restore, copy, export or dump production data into staging, a laptop, a test database, a spreadsheet or a chat. This includes "just one venue" and "just to reproduce a bug".
- Local and staging databases are filled from `supabase/seed.sql`: invented venues, events, guests and reservations. `npx supabase db reset` loads it. Demo logins: staff `demo@example.com` / `demo-password-123`, couple `demo-couple` / `demo-couple-123`, floor-plan lock `1234`.
- To reproduce a production bug, recreate the shape of the data in the seed or in a test, not the data itself.
- The only place a production backup may be restored is the isolated project used for the restore drill (DATA-002), which is deleted afterwards.
- Anyone with production database access (see [HOSTING.md](HOSTING.md)) is bound by this rule.
