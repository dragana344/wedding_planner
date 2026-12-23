#!/usr/bin/env bash
# Loads the database part of a backup into a project that already has this
# repository's migrations and no venues yet (DATA-002, docs/production/BACKUPS.md).
#
#   TARGET_DB_URL=postgresql://... scripts/backup/restore-database.sh <backup-dir>
#
# The migrations make the tables, the triggers on auth.users, the storage
# policies and the scheduled jobs; a schema dump does not carry the last three.
# Everything is one transaction: it loads completely or not at all.
#
# Left out: tables outside public, auth and storage, and tables without rows.
# Those are Supabase's own, and a new project may not have them or refuse them.
set -euo pipefail
dir=${1:?Usage: TARGET_DB_URL=... $0 <backup-dir>}
: "${TARGET_DB_URL:?TARGET_DB_URL is not set}"
PSQL=${PSQL:-psql}
[ -f "$dir/data.sql.gz" ] || { echo "No data.sql.gz in $dir"; exit 1; }

venues=$($PSQL "$TARGET_DB_URL" -Atc 'select count(*) from public.venues')
if [ "$venues" != 0 ]; then echo "The target already has $venues venue(s). Restore only into an empty project."; exit 1; fi

app_data() {
  LC_ALL=C awk '
    !copying && /^COPY / { copying = 1; wanted = /^COPY "(public|auth|storage)"\./; header = $0; next }
    copying && $0 == "\\." { if (wanted && !header) print; copying = 0; next }
    copying { if (wanted) { if (header) print header; print }; header = ""; next }
    /^SELECT pg_catalog\.setval\(/ && !/setval\(.\"(public|auth|storage)\"\./ { next }
    { print }'
}

errors=$dir/restore-errors.txt
if ! {
  echo 'begin;'
  echo 'set session_replication_role = replica;'
  # What the migrations put in (plans, settings, buckets) comes from the backup instead.
  echo "do \$\$ declare t text; begin
    select string_agg(format('%I.%I', schemaname, tablename), ', ') into t from pg_tables where schemaname = 'public';
    execute 'truncate ' || t || ' cascade';
  end \$\$;"
  echo 'delete from storage.objects; delete from storage.buckets; delete from auth.users;'
  # A damaged file must not be committed half: no "commit", and all is undone.
  gzip -dc "$dir/data.sql.gz" | app_data && echo 'commit;'
} | $PSQL "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -q -o /dev/null 2> "$errors"; then
  # The message about a refused row quotes it: people's data. Only its place is
  # shown. A missing table or column and a missing permission hold no data.
  echo "Nothing was restored: $(sed -nE \
    -e 's/^.*ERROR: +(42(P01|703|501): .*)$/\1/p' \
    -e '/42(P01|703|501): /!s/^.*ERROR: +([0-9A-Z]{5}):.*/error \1/p' \
    -e 's/^CONTEXT: +COPY ([^,:]+(, line [0-9]+)?).*/at \1/p' "$errors" | head -2 | paste -sd ' ' -)"
  # The drill deletes its folder, and this file with it.
  [ -n "${DRILL:-}" ] || echo "The whole message is in $errors. It can quote people's data: do not share it."
  exit 1
fi
echo "Database restored: $($PSQL "$TARGET_DB_URL" -Atc "select (select count(*) from public.venues) || ' venues, ' || (select count(*) from public.events) || ' events, ' || (select count(*) from auth.users) || ' sign-ins'")"
