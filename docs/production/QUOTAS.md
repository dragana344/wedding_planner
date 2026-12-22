# Limits that can stop the product (OBS-004)

Fill in "Current" from each dashboard at launch and review monthly. Alert thresholds are set in each provider where it supports usage alerts; otherwise the monthly review is the check.

| Provider | Limit | Plan ceiling | Current | Alert at | Where to see / set alert | If hit |
|---|---|---|---|---|---|---|
| Supabase (Pro) | Database size | 8 GB included (then billed) | | 70 % | Org → Usage; spend cap off → billing alerts | Upgrade compute/disk; clean old data (DATA-007) |
| Supabase | Storage size | 100 GB included | | 70 % | Org → Usage | Orphan sweep (DATA-011); image limits (SEC-028) |
| Supabase | Egress | 250 GB included | | 70 % | Org → Usage | Cache headers / image optimisation (PERF-001) |
| Supabase | Monthly active users | 100 000 | | 70 % | Org → Usage | — |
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
