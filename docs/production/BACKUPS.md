# Backups and restore (DATA-001, DATA-002)

## What is backed up

| Layer | Mechanism | Frequency | Retention | Where |
|---|---|---|---|---|
| Database (Postgres) | Supabase managed backups: **none now**, they come with Pro and the project is on Free (seen on 25 Dec 2026) | On Pro: daily (+ PITR if enabled) | None now; 7 days on Pro (PITR: chosen window) | Supabase, eu-west-1 |
| Database, off-site | `.github/workflows/backup.yml`: `supabase db dump` (roles, schema, data) | Nightly 01:30 UTC | 35 days (R2 lifecycle rule) | Cloudflare R2 bucket `kade-si-backups`, under `daily/` (EU jurisdiction) |
| Storage objects (photos) | Same workflow: `scripts/backup/download-storage.mjs` copies every Supabase bucket, albums from before R2 included (unfinished uploads in `event-media-uploads` left out) | Nightly | 35 days | Same R2 archive (`backup-<timestamp>.tar.gz.enc`, AES-256, key `BACKUP_ENCRYPTION_KEY`) |
| Guests' album files (R2 bucket `kade-si-media`, `lib/media/r2.ts`) | Same workflow, job `albums`: `scripts/backup/copy-albums.mjs` copies each new file once | Nightly | As long as the original; 30 days after it is deleted | `kade-si-backups`, under `albums/` (not in the archive and not encrypted with our key: R2 encrypts at rest) |

Supabase's own backups do **not** contain Storage objects; the nightly archive is the only copy of those photos outside Supabase.

**Freshness:** the workflow's `freshness` job fails if the newest archive in R2 is older than 36 hours; a failed scheduled workflow emails the repository admins (make sure notifications for Actions are on). Uptime monitoring (OBS-003) is separate.

## Setup (owner)

1. Only on Pro: Supabase → Database → Backups: confirm daily backups are listed. Optional: enable PITR. On Free the nightly archive below is the only copy of the database.
2. Cloudflare R2: bucket `kade-si-backups`, jurisdiction EU, no public access, lifecycle rule "delete objects older than 35 days" **for the prefix `daily/` only** (without the prefix it would delete the album copies); API token *Object Read & Write* scoped to that bucket. A second token, *Object Read only*, scoped to `kade-si-media`: the job can read the albums but never change them.
   An EU-jurisdiction bucket has its own address: `https://<account_id>.eu.r2.cloudflarestorage.com` (with `.eu`). The address without it answers "bucket not found". `kade-si-media` is not an EU-jurisdiction bucket (location Eastern Europe), so its address has no `.eu`; `copy-albums.mjs` derives it from `R2_ENDPOINT` (set `R2_MEDIA_ENDPOINT` in the workflow if the albums ever move).
3. Add these **repository** secrets (GitHub → Settings → Secrets and variables → Actions, or `gh secret set <NAME>`):
   - `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT` (the address above), `R2_BUCKET` (`kade-si-backups`).
   - `R2_MEDIA_BUCKET` (`kade-si-media`), `R2_MEDIA_READ_KEY_ID`, `R2_MEDIA_READ_SECRET` (the read-only token).
   - `BACKUP_ENCRYPTION_KEY`: a long random passphrase (`openssl rand -base64 48`). **Store it in the owner's password manager first**: archives cannot be restored without it, and GitHub secrets cannot be read back. Then run `gh secret set BACKUP_ENCRYPTION_KEY`, and only when it asks for the secret copy the key from the password manager and paste it.

   The database and Storage are read with `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD`, which the deploy already uses.
4. Run the workflow once by hand (Actions → Backup → Run workflow), download that archive and open it with the key **from the password manager** (step 1 of the restore drill below). Do the same after every change of the key: only this shows that the kept key is the one in GitHub.

The workflow does not use the `production` environment: its reviewer approval would hold every nightly run until somebody clicks (no run between 2026-11-19 and 2026-12-19 ever made a backup for that reason).

Who can restore: the Supabase org owner (managed backups/PITR) and anyone holding the R2 token (archives). Keep both lists short.

## Restore procedures

### A. Database from Supabase (most incidents)

Supabase → Database → Backups → pick a daily backup (or a PITR timestamp) → Restore. This replaces the whole database: everything written after that point is lost. Storage objects are unaffected.

### B. From the off-site archive (Supabase backup unusable, or project lost)

```bash
aws s3 cp s3://kade-si-backups/daily/backup-<stamp>.tar.gz.enc . --endpoint-url https://<account_id>.eu.r2.cloudflarestorage.com
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_KEY -in backup-<stamp>.tar.gz.enc | tar -xzf -
# an EMPTY Supabase project (new, or the drill project), first with this repository's migrations:
npx supabase db push --db-url "$TARGET_DB_URL"
TARGET_DB_URL="$TARGET_DB_URL" scripts/backup/restore-database.sh backup
# photos:
SUPABASE_URL=<target> SUPABASE_SERVICE_ROLE_KEY=<target key> node scripts/backup/upload-storage.mjs backup/storage
```

Album files in R2 are not touched by a database restore. If they are lost too, copy them back: `aws s3 sync s3://kade-si-backups/albums s3://kade-si-media/albums --endpoint-url <the same address>` with a token that can write to `kade-si-media`.

`restore-database.sh` refuses a project that already has venues, and loads everything in one transaction. The migrations come first because a dump of the schema does not carry the trigger on `auth.users`, the storage policies and the scheduled jobs; `schema.sql` and `roles.sql` are kept for reference. Use the repository as it was at the backup's date if migrations were added since.

It leaves out the tables of other schemas (Supabase's own) and tables without rows. When the database refuses something, nothing is restored; the terminal shows only the error's code and place, and the whole message, which can quote people's data, stays in `backup/restore-errors.txt`.

Then point the app at the restored project (Vercel env), redeploy, and check `/api/health`.

**After any restore, re-apply erasures made since the backup was taken**: every `event_personal_data_erased` and `venue_account_deleted` row in `audit_log` newer than the backup identifies an event or venue whose personal data must be erased again (`erase_event_personal_data`, `delete_venue_account`, see RETENTION.md). A restored backup must never bring erased people back.

## Restore drill (DATA-002)

Once before launch, then every quarter:

1. Download the newest archive: Cloudflare → R2 → `kade-si-backups` → `daily/` → the newest file → **...** → Download. Look into it before there is any project:

   ```bash
   node scripts/backup/restore-drill.mjs ~/Downloads/backup-<stamp>.tar.gz.enc
   ```

   It asks for `BACKUP_ENCRYPTION_KEY` (the owner's password manager) and says how many venues, events, guests, reservations and users it holds, and how large the largest file is. Compare the numbers with the live admin panel.
2. Create an isolated Supabase project `wedding-planner-restore-drill` in eu-west-1. It is the **only** place a production backup may ever be restored (DATA-010). A Free project takes files up to 50 MB; with a larger one, create it in a paid organization and raise Storage → Settings → Global file size limit above that file.
3. Run the drill, with the address from Connect → Session pooler in that project, as it is shown there (without the password):

   ```bash
   node scripts/backup/restore-drill.mjs ~/Downloads/backup-<stamp>.tar.gz.enc "<address>"
   ```

   It asks for the encryption key, the database password and the two API keys. Then it applies the migrations, runs `restore-database.sh`, compares the number of rows of every table with the archive, sends the files, brings them back and compares each one. It passes only when all of it is the same. Production and any project with other venues are refused. If it stops at the files, the same command goes on from there.
4. The app opens on the restored data at `http://localhost:3457`, only on this computer and without e-mail; `.env.local` stays as it is. The terminal shows where a venue, a couple and an admin sign in; the accounts and passwords are those of the live site. Use a private window: an ordinary one can answer "This page isn't working", because it sends the cookies of every other project on localhost. See the data and a photo, then press Ctrl+C. The decrypted copies are deleted by the script.
5. **Delete the drill project** and the downloaded archive. Never keep the project as staging.
6. Record the drill below, with the times from the line "Passed".

| Date | Archive | Time to restore | Result | Notes | By |
|---|---|---|---|---|---|
| 2026-12-19 | local test database (231 venues, 320 events, 77 files), not production | under 1 min | pass | All 67 tables identical after a reset and restore; all files identical after being deleted and restored. A drill with a production archive in an isolated project is still to do | Claude |
| 2026-12-23 | `daily/backup-2026-12-23T2134Z.tar.gz.enc` (126 MB), production, into an isolated project | 6 min (migrations 143 s, database 20 s, files 172 s) | pass | All 72 tables have as many rows as in the archive; all 36 files came back the same. A couple signed in and saw their data; that is the app's own session, not Supabase Auth. **Not seen:** a password sign-in (venue or admin). The one try, as an admin, answered "wrong e-mail or password"; the app used the right project and key, and the same e-mail and password do work on the live site (2026-12-24). The restore keeps passwords: in a local database an invented account signed in with its own password after the same export and `restore-database.sh` (2026-12-24). Why the drill refused was not found. Begin the next drill with that: the page no longer blames the password for every refusal | Filip, with the script |
