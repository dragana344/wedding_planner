// @vitest-environment node
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/backup/restore-database.sh with a stand-in for psql, which keeps the
// SQL it is given. The real load was done on a local stack and is repeated in
// every restore drill (docs/production/BACKUPS.md).

const DUMP = String.raw`SET session_replication_role = replica;

SET statement_timeout = 0;

COPY "auth"."users" ("id", "email") FROM stdin;
u1	ana@example.com
\.

COPY "auth"."oauth_clients" ("id") FROM stdin;
\.

COPY "public"."event_guests" ("id", "message") FROM stdin;
g1	See you there\nAna
COPY "cron"."job" ("id") FROM stdin;	a guest may write anything
SELECT pg_catalog.setval('"cron"."jobid_seq"', 1, true);	this too
\.

COPY "supabase_functions"."hooks" ("id") FROM stdin;
7
\.

COPY "storage"."objects" ("id", "name") FROM stdin;
o1	photo.jpg
\.

SELECT pg_catalog.setval('"auth"."refresh_tokens_id_seq"', 12, true);
SELECT pg_catalog.setval('"supabase_functions"."hooks_id_seq"', 7, true);

RESET ALL;
`;

let folder: string;

/** Runs the script; `error` is what psql would answer to the load. */
function restore({ venues = 0, error = "", drill = "" } = {}) {
  const sql = path.join(folder, "sql");
  const { status, stdout, stderr } = spawnSync(path.resolve("scripts/backup/restore-database.sh"), [folder], {
    encoding: "utf8",
    env: { ...process.env, TARGET_DB_URL: "postgresql://target", PSQL: path.join(folder, "psql"), VENUES: String(venues), ERROR: error, SQL: sql, DRILL: drill },
  });
  return { status, output: stdout + stderr, sql: existsSync(sql) ? readFileSync(sql, "utf8") : "" };
}

beforeEach(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), "restore-database-"));
  writeFileSync(path.join(folder, "data.sql.gz"), gzipSync(DUMP));
  writeFileSync(
    path.join(folder, "psql"),
    `#!/usr/bin/env bash
case "$*" in *"select count(*) from public.venues"*) echo "$VENUES"; exit;; *"' venues, '"*) echo "summary"; exit;; esac
cat > "$SQL"
[ -z "$ERROR" ] || { printf '%s\\n' "$ERROR" >&2; exit 3; }
`,
  );
  chmodSync(path.join(folder, "psql"), 0o755);
});
afterEach(() => rmSync(folder, { recursive: true }));

describe("restore-database.sh", () => {
  it("loads everything in one transaction, with the triggers off", () => {
    const { status, sql } = restore();

    expect(status).toBe(0);
    expect(sql).toMatch(/^begin;\nset session_replication_role = replica;\n/);
    expect(sql).toMatch(/\ncommit;\n$/);
    expect(sql).toContain('COPY "auth"."users" ("id", "email") FROM stdin;\nu1\tana@example.com\n\\.\n');
    expect(sql).toContain('COPY "storage"."objects" ("id", "name") FROM stdin;\no1\tphoto.jpg\n\\.\n');
    expect(sql).toContain(`setval('"auth"."refresh_tokens_id_seq"', 12, true)`);
  });

  it("leaves out what is Supabase's own: other schemas, and empty tables a new project may refuse", () => {
    const { sql } = restore();

    expect(sql).not.toContain("supabase_functions");
    expect(sql).not.toContain("oauth_clients");
  });

  it("keeps every row as it is, also one that reads like a command", () => {
    expect(restore().sql).toContain(
      String.raw`g1	See you there\nAna
COPY "cron"."job" ("id") FROM stdin;	a guest may write anything
SELECT pg_catalog.setval('"cron"."jobid_seq"', 1, true);	this too
\.
`,
    );
  });

  it("refuses a project that already has venues", () => {
    const { status, output, sql } = restore({ venues: 3 });

    expect(status).toBe(1);
    expect(output).toContain("already has 3 venue(s)");
    expect(sql).toBe("");
  });

  it("never commits half of a damaged backup", () => {
    const whole = gzipSync(DUMP);
    writeFileSync(path.join(folder, "data.sql.gz"), whole.subarray(0, whole.length - 30));
    const { status, sql } = restore();

    expect(sql).toContain("begin;");
    expect(sql).not.toContain("commit;");
    expect(status).toBe(1);
  });

  it("names a refused row's place, never what it says: the output ends up in chats", () => {
    const { status, output } = restore({
      error: `psql:<stdin>:21: ERROR:  23505: duplicate key value violates unique constraint "users_email_key"
DETAIL:  Key (email)=(ana@example.com) already exists.
CONTEXT:  COPY users, line 4: "u1	ana@example.com"`,
    });

    expect(status).toBe(1);
    expect(output).toContain("23505");
    expect(output).toContain("users, line 4");
    expect(output).not.toContain("ana@example.com");
    expect(readFileSync(path.join(folder, "restore-errors.txt"), "utf8")).toContain("ana@example.com");
  });

  it("points to the whole message, except in a drill, which deletes it", () => {
    const error = "psql:<stdin>:21: ERROR:  23505: duplicate key";

    expect(restore({ error }).output).toContain("restore-errors.txt");
    expect(restore({ error, drill: "1" }).output).toMatch(/^Nothing was restored: error 23505\n$/);
  });

  it("says in full what the project does not have or does not allow", () => {
    const { output } = restore({ error: 'psql:<stdin>:9: ERROR:  42703: column "new_one" of relation "sessions" does not exist\nLOCATION:  CopyGetAttnums, copy.c:907' });

    expect(output).toContain('column "new_one" of relation "sessions" does not exist');
  });
});
