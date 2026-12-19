#!/usr/bin/env bash
# Loads the database part of a backup into a project that already has this
# repository's migrations and no venues yet (DATA-002, docs/production/BACKUPS.md).
#
#   TARGET_DB_URL=postgresql://... scripts/backup/restore-database.sh <backup-dir>
#
# The migrations make the tables, the triggers on auth.users, the storage
# policies and the scheduled jobs; a schema dump does not carry the last three.
# Everything is one transaction: it loads completely or not at all.
set -euo pipefail
dir=${1:?Usage: TARGET_DB_URL=... $0 <backup-dir>}
: "${TARGET_DB_URL:?TARGET_DB_URL is not set}"
PSQL=${PSQL:-psql}
[ -f "$dir/data.sql.gz" ] || { echo "No data.sql.gz in $dir"; exit 1; }

venues=$($PSQL "$TARGET_DB_URL" -Atc 'select count(*) from public.venues')
if [ "$venues" != 0 ]; then echo "The target already has $venues venue(s). Restore only into an empty project."; exit 1; fi

{
  echo 'begin;'
  echo 'set session_replication_role = replica;'
  # What the migrations put in (plans, settings, buckets) comes from the backup instead.
  echo "do \$\$ declare t text; begin
    select string_agg(format('%I.%I', schemaname, tablename), ', ') into t from pg_tables where schemaname = 'public';
    execute 'truncate ' || t || ' cascade';
  end \$\$;"
  echo 'delete from storage.objects; delete from storage.buckets; delete from auth.users;'
  gzip -dc "$dir/data.sql.gz"
  echo 'commit;'
} | $PSQL "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -q -o /dev/null
echo "Database restored: $($PSQL "$TARGET_DB_URL" -Atc "select (select count(*) from public.venues) || ' venues, ' || (select count(*) from public.events) || ' events, ' || (select count(*) from auth.users) || ' sign-ins'")"
