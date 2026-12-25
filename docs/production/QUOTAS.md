# Limits that can stop the product (OBS-004)

Fill in "Current" from each dashboard at launch and review monthly. Alert thresholds are set in each provider where it supports usage alerts; otherwise the monthly review is the check.

| Provider | Limit | Plan ceiling | Current | Alert at | Where to see / set alert | If hit |
|---|---|---|---|---|---|---|
| Supabase (**Free**, seen on 25 Dec 2026) | Database size | 0.5 GB (Pro: 8 GB) | | 70 % | Org → Usage | Clean old data (DATA-007) or move to Pro |
| Supabase | Storage size | 1 GB (Pro: 100 GB) | | 70 % | Org → Usage | Orphan sweep (DATA-011); image limits (SEC-028) |
| Supabase | Egress, and separately cached egress | 5 GB and 5 GB a month (Pro: 250 GB and 250 GB) | | 70 % | Org → Usage | The nightly backup is the largest reader: it downloads every photo in Supabase each night. Copy each photo once, as `copy-albums.mjs` does for the albums, or move to Pro. Then cache headers / image optimisation (PERF-001) |
| Supabase | Monthly active users | 50 000 (Pro: 100 000) | | 70 % | Org → Usage | — |
| Supabase | Pause when unused | after 7 days with too few requests (Free only) | — | two emails to the project's owner, the first about a week before | [Project pausing](https://supabase.com/docs/guides/platform/free-project-pausing) | Our daily jobs read the database, so it should not come to this. Resume it in the dashboard |
| Supabase | Direct DB connections | per compute size (e.g. 60 on Micro) | | 80 % | Reports → Database | Use the pooler; raise compute |
| Supabase | Auth emails / hour | as set in Auth → Rate limits (100) | | on errors | Auth logs | Raise limit; check Resend quota |
| Supabase | Max upload size | 50 MB default (Pro: configurable) | | — | Storage settings | SEC-005 |
| Vercel (Hobby for now) | Function invocations / Active CPU | 1 000 000 invocations, 4 CPU-hours | | 75 % | Team → Usage | Stops until 30 days have passed; move to Pro |
| Vercel | Fast data transfer (bandwidth) | 100 GB | | 75 % | Team → Usage | CDN caching; move to Pro |
| Vercel | Image transformations | 5 000 | | 75 % | Team → Usage | Only the landing page and the invitation photo use it; move to Pro |
| Vercel | Cron jobs | 100 per project, each at most once a day (Hobby) | 16 | — | Project → Settings → Cron Jobs | A job more often than daily fails the deployment, so the reminders are 14 daily jobs, one per hour (SETUP.md §3.4) |
| Vercel | Function body size | 4.5 MB per request | — | — | fixed | Uploads over this must go direct to Storage (SEC-005) |
| Resend | Emails / day and / month | Free: 100/day, 3 000/month | | 80 % | Resend → Usage | Upgrade plan |
| Sentry | Errors / month | 5 000 (free Developer plan, one user) | | 80 % | Sentry → Stats; spike protection on | Raise quota / sample |
| Upstash | — | not used (rate limits live in Postgres) | — | — | — | — |
| Cloudflare R2 | Storage | 10 GB free, then per GB | | 80 % | R2 → Overview | Lifecycle rule (35 days) |
| Domain | Registration expiry | yearly | | 30 days before | Registrar auto-renew on | Renew |
| TLS | Certificate | auto-renewed by Vercel | — | — | Vercel → Domains | — |
