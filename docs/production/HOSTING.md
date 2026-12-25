# Hosting (INFRA-001)

Where production runs, who can change it, and who can see the data. No credentials here: see [SECRETS.md](SECRETS.md).

## Summary

| Layer | Provider | Account / project | Region | Plan |
|---|---|---|---|---|
| Web app (Next.js, API routes, middleware) | **Vercel** | Team *GoDevLab Production's projects* (`godevlab-productions-projects`), project **`wedding-planner`** | Functions: **`dub1`** (Dublin), set in `vercel.json` | **Hobby** for now; Pro is required for commercial use (INFRA-007), see [DECISIONS.md](DECISIONS.md), 2026-12-22 |
| Database, Auth, Storage | **Supabase Cloud** | Organization *Wedding Planner*, project **`kade-sum`** (ref `vltzigldrqcvkxwylzbx`) | **`eu-west-1`** (Ireland) | **Free** (seen on 25 Dec 2026): no backups at Supabase, no leaked password protection, limits in [QUOTAS.md](QUOTAS.md). Our own nightly copy does not depend on the plan ([BACKUPS.md](BACKUPS.md)) |
| DNS / domain | *To be bought* (INFRA-002). Recommended: Cloudflare DNS | — | — | — |
| Transactional email | **Resend** (INFRA-006), on a verified subdomain | live since 2026-12-22 | US for the stored data; the region set in Resend is only where mail is sent from | Free tier to start (100 emails a day, see [QUOTAS.md](QUOTAS.md)) |
| Error tracking | **Sentry** (OBS-001), EU data region | Organization *KadeSi* (`kadesi-bq`), project **`kade-si`** | EU (`de.sentry.io`) | Developer (free: 5 000 errors a month, one user) |
| Off-site backups | **Cloudflare R2** (DATA-001), EU-jurisdiction bucket | `kade-si-backups`, nightly since 2026-12-19 | EU | Pay as you go |
| Rate limiting store | **Postgres** (`rate_limits` table in the same Supabase project, migration 0037) — no extra provider | — | `eu-west-1` | — |

Why these regions: users and their guests are in North Macedonia / the EU; keeping the function region equal to the database region makes every server-side query a same-region round trip (measured from a laptop in Skopje to `eu-west-1`: 120–370 ms per request; same-region: single-digit ms).

## Environments

| Environment | App | Database | Notes |
|---|---|---|---|
| Production | Vercel Production (branch `main`) | Supabase `kade-sum` | The only place real personal data lives |
| Preview | Vercel Preview deployments | Only `wedding-planner-staging`, never production (REL-002 / DATA-010) | No previews yet: the variables pointed at `kade-sum`, were removed on 2026-12-22, and a preview build stops with the missing name. What to do before staging's keys go in: [ENVIRONMENTS.md](ENVIRONMENTS.md) |
| Local | `npm run dev` | `wedding-planner-staging` or local Docker Supabase | Never production keys (DATA-010) |
| Tests | Vitest | Local Docker Supabase only (enforced by `vitest.setup.ts`) | |

## Access (roles, not people)

| Action | Who | Where it is controlled |
|---|---|---|
| Deploy to production | Owners/members of the Vercel team; after CICD-003 only via merges to `main` with the gated `production` GitHub environment | Vercel team members, GitHub branch protection (CICD-006) |
| Apply database migrations | Supabase org owners/admins, via `npx supabase db push` or the CI job (DATA-003) | Supabase org members; CI secret `SUPABASE_ACCESS_TOKEN` |
| Read production data (dashboard / SQL editor) | Supabase org owners/admins/developers | Supabase org roles — keep this list short |
| Read logs | Vercel team members (function logs), Supabase org members (API/auth logs) | |
| Rotate keys | Supabase org owner, Vercel team owner | [SECRETS.md](SECRETS.md) |

Keep member lists minimal and review them quarterly. Every person with Supabase org access can read guests' personal data.

## Open hosting questions (from 00-target-overview.md)

| Question | Answer |
|---|---|
| Supabase Pro approved, which region? | Region decided: **`eu-west-1`** (project already created there). Plan: **Free** for now ([DECISIONS.md](DECISIONS.md), Open 1). |
| Vercel Pro approved? | Postponed by the owner on 2026-12-22, **Hobby for now**. Proposed: Pro at the latest before the first real venue. |
