// Proves that a backup can be restored (DATA-002, docs/production/BACKUPS.md).
//
//   node scripts/backup/restore-drill.mjs <archive>              what is in it
//   node scripts/backup/restore-drill.mjs <archive> "<address>"  the whole drill
//
// <archive> is backup-<date>.tar.gz.enc, downloaded from R2. <address> is
// Connect → Session pooler in the empty project wedding-planner-restore-drill.
// The keys are asked for and never shown. The decrypted files live in a
// temporary folder that goes away with this run, and no line quotes a row, so
// the output can be shared. At the end the app opens on the restored data.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statfsSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createGunzip } from "node:zlib";
import { askForAccess, askUntilRight, openTerminal, passwordProblem, pushMigrations, query, readAddress, requireNode22, ROOT, verified } from "../supabase-project.mjs";

/** @typedef {{ name: string, columns: string[], rows: number }} Table */
/** @typedef {ReturnType<typeof hostedProject>} Project */

// The schemas restore-database.sh loads. Any other is Supabase's own.
const LOADED = /^(public|auth|storage)\./;
// The same numbers in these: the project holds this backup already.
const MAIN = ["public.venues", "public.events", "public.event_guests", "public.reservations", "auth.users"];
const MB = 1024 * 1024;
const megabytes = (/** @type {number} */ bytes) => `${Math.max(1, Math.round(bytes / MB))} MB`;

/** The way backup.yml packed it, backwards. @param {string} archive @param {string} key @param {string} folder */
function unpack(archive, key, folder) {
  const open = 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_ENCRYPTION_KEY -in "$1"';
  const bash = (/** @type {string} */ command) =>
    spawnSync("bash", ["-o", "pipefail", "-c", command, "bash", archive, folder], { env: { ...process.env, BACKUP_ENCRYPTION_KEY: key }, stdio: ["ignore", "pipe", "ignore"] });
  if (bash(`${open} | tar -xzf - -C "$2"`).status === 0) return null;
  // Every tar.gz starts with these three bytes. With another key they are different.
  if (bash(`${open} | head -c 3`).stdout.toString("hex") !== "1f8b08") return `This is not the key of this archive (${key.length} characters).`;
  throw new Error("The key is right, but the archive is not complete. Download it again.");
}

/** Every table of the dump, with its columns and how many rows follow. @param {string} dump */
async function tablesIn(dump) {
  /** @type {Table[]} */
  const tables = [];
  let copying = false;
  let rest = "";
  for await (const chunk of createReadStream(dump).pipe(createGunzip()).setEncoding("utf8")) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      const [, schema, table, columns] = (!copying && /^COPY "(\w+)"\."(\w+)" \((.*)\) FROM stdin;$/.exec(line)) || [];
      if (table) tables.push({ name: `${schema}.${table}`, columns: [...columns.matchAll(/"([^"]+)"/g)].map((column) => column[1]), rows: 0 });
      else if (copying && line !== "\\.") tables[tables.length - 1].rows += 1;
      copying = Boolean(table) || (copying && line !== "\\.");
    }
  }
  return tables;
}

/** The files of a folder made by download-storage.mjs, by name. @param {string} storage */
function filesIn(storage) {
  /** @type {Record<string, Record<string, { type?: string, cache?: string }>>} */
  const index = JSON.parse(readFileSync(path.join(storage, "index.json"), "utf8"));
  // "no-cache" comes back as "max-age=0", which says the same.
  const seconds = (/** @type {string | undefined} */ cache) => /max-age=(\d+)/.exec(cache ?? "")?.[1] ?? "0";
  return new Map(
    Object.entries(index).flatMap(([bucket, objects]) => Object.entries(objects).map(([name, { type, cache }]) => [`${bucket}/${name}`, `${type} ${seconds(cache)}`])),
  );
}

/** @param {string} file */
async function fingerprint(file) {
  if (!existsSync(file)) return "no file";
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * What the drill does in the project.
 * @param {{ url: string, database: string, password: string, secret: string }} access
 */
function hostedProject({ url, database, password, secret }) {
  const quoted = (/** @type {string} */ name) => name.split(".").map((part) => `"${part}"`).join(".");
  const storage = (/** @type {string} */ script, /** @type {string} */ folder) =>
    spawnSync(process.execPath, [path.join(ROOT, "scripts/backup", script), folder], {
      env: { ...process.env, SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: secret },
      stdio: ["ignore", "inherit", "inherit"],
    }).status === 0;
  return {
    /** How many rows each table has; a table that is not there is left out. @param {string[]} names @returns {Promise<Record<string, number>>} */
    async rows(names) {
      const there = await query(database, password, "select name from unnest($1::text[]) as name where to_regclass(name) is not null", [names.map(quoted)]);
      if (there.length === 0) return {};
      const counts = await query(database, password, there.map(({ name }) => `select '${name}' as name, count(*)::int as rows from ${name}`).join(" union all "));
      return Object.fromEntries(counts.map(({ name, rows }) => [name.replaceAll('"', ""), rows]));
    },
    /** The columns of the backup that this project does not have or does not show. @param {Table[]} tables @returns {Promise<string[]>} */
    async unknown(tables) {
      const missing = await query(
        database,
        password,
        `select wanted.name || '.' || wanted.column as name
         from jsonb_to_recordset($1::jsonb) as wanted(name text, "column" text)
         where not exists (
           select from information_schema.columns c
           where c.table_schema || '.' || c.table_name = wanted.name and c.column_name = wanted.column and c.is_generated = 'NEVER'
         )`,
        [JSON.stringify(tables.flatMap(({ name, columns }) => columns.map((column) => ({ name, column }))))],
      );
      return missing.map(({ name }) => name);
    },
    push: () => pushMigrations(database, password),
    // They delete what has expired. In the drill the rows stay as they came, so
    // that a second try finds the same ones.
    stopJobs: () => query(database, password, "select cron.alter_job(jobid, active := false) from cron.job"),
    /** @param {string} backup */
    restore: (backup) =>
      spawnSync(path.join(ROOT, "scripts/backup/restore-database.sh"), [backup], {
        env: { ...process.env, TARGET_DB_URL: verified(database), PGPASSWORD: password, DRILL: "1" },
        stdio: ["ignore", "inherit", "inherit"],
      }).status === 0,
    /** @param {string} folder */
    upload: (folder) => storage("upload-storage.mjs", folder),
    /** @param {string} folder */
    download: (folder) => storage("download-storage.mjs", folder),
  };
}

/**
 * @param {{
 *   archive: string,
 *   address?: string,
 *   ask: (question: string) => Promise<string>,
 *   say: (line: string) => void,
 *   passwordProblem: (address: string, password: string) => Promise<string | null>,
 *   open: (access: Parameters<typeof hostedProject>[0]) => Project,
 * }} options
 */
export async function restoreDrill({ archive, address, ask, say, passwordProblem, open }) {
  const target = address ? readAddress(address) : null;
  if (!archive.endsWith(".tar.gz.enc") || !existsSync(archive)) throw new Error("Give the archive from R2 first: the path to backup-<date>.tar.gz.enc.");
  const { size } = statSync(archive);
  const disk = statfsSync(os.tmpdir());
  // Unpacked, and once more downloaded from the project to compare.
  if (disk.bavail * disk.bsize < 4 * size) throw new Error(`Free up some space first: the drill needs ${megabytes(4 * size)} on this disk.`);

  const folder = mkdtempSync(path.join(os.tmpdir(), "restore-drill-"));
  const clean = () => rmSync(folder, { recursive: true, force: true });
  process.once("exit", clean);
  try {
    say(`Opening ${path.basename(archive)}, ${megabytes(size)}.`);
    await askUntilRight({ ask, say }, "Encryption key of the backups", (key) => unpack(archive, key, folder));
    const backup = path.join(folder, "backup");
    const storage = path.join(backup, "storage");
    const tables = await tablesIn(path.join(backup, "data.sql.gz"));
    const files = filesIn(storage);
    const inArchive = (/** @type {string} */ name) => tables.find((table) => table.name === name)?.rows ?? 0;
    say(`Database: ${tables.reduce((sum, table) => sum + table.rows, 0)} rows. ${MAIN.map((name) => `${name.split(".")[1]} ${inArchive(name)}`).join(", ")}.`);
    const sizes = [...files.keys()].map((name) => statSync(path.join(storage, name)).size);
    const largest = Math.max(0, ...sizes);
    const all = sizes.reduce((sum, one) => sum + one, 0);
    say(`Files: ${files.size}, ${megabytes(all)}. The largest: ${megabytes(largest)}.`);
    if (largest > 50 * MB) {
      say("That is more than a Free project takes. The drill project must be in a paid organization, with Storage → Settings → Global file size limit above it.");
    }
    if (!target) return null;

    const { password, publishable, secret } = await askForAccess({ ask, say, passwordProblem }, target);
    const project = open({ ...target, password, secret });
    /** @type {string[]} */
    const times = [];
    const step = (/** @type {string} */ name, /** @type {() => boolean} */ work, about = `${name}.`) => {
      say(about);
      const start = Date.now();
      if (!work()) throw new Error(`${name}: failed, the reason is above.`);
      times.push(`${name.toLowerCase()} ${Math.ceil((Date.now() - start) / 1000)} s`);
    };

    const held = await project.rows(MAIN);
    const loaded = tables.filter((table) => LOADED.test(table.name));
    if (!held["public.venues"]) {
      step("Migrations", project.push);
      const unknown = await project.unknown(loaded.filter((table) => table.rows));
      if (unknown.length) throw new Error(`The project does not have these columns of the backup. Nothing was restored.\n${unknown.join("\n")}`);
      await project.stopJobs().catch((error) => say(`The jobs of the database stay on: ${error.message}.`));
      step("Database", () => project.restore(backup));
    } else if (MAIN.every((name) => held[name] === inArchive(name))) {
      say("The project already holds this backup. Only the files are sent again.");
    } else {
      throw new Error("This project holds other venues: the drill needs an empty project. Nothing was done.");
    }

    const compared = loaded.filter((table) => table.rows || table.name.startsWith("public."));
    const now = await project.rows(compared.map((table) => table.name));
    const uneven = compared.filter((table) => now[table.name] !== table.rows);
    if (uneven.length) {
      throw new Error(`The database is not the same:\n${uneven.map(({ name, rows }) => `${name}: ${rows} in the archive, ${now[name] ?? "nothing"} in the project`).join("\n")}`);
    }
    const others = tables.filter((table) => table.rows && !LOADED.test(table.name)).map((table) => table.name);
    if (others.length) say(`Not restored, because they are Supabase's own: ${others.join(", ")}.`);

    // 0.3 MB a second each way, measured on a home connection on 2026-12-23.
    step("Files", () => project.upload(storage), `Files: ${megabytes(all)} to the project, then back. About ${Math.ceil(all / (10 * MB))} min on a slow connection.`);
    const again = path.join(folder, "again");
    step("Files back", () => project.download(again));
    const back = filesIn(again);
    const changed = [];
    for (const [name, about] of files) {
      const same = back.get(name) === about && (await fingerprint(path.join(again, name))) === (await fingerprint(path.join(storage, name)));
      if (!same) changed.push(name);
    }
    if (changed.length) throw new Error(`These files are not the same:\n${changed.join("\n")}`);

    say(`Passed: ${path.basename(archive)}. All ${compared.length} tables have as many rows as in the archive, and all ${files.size} files are the same. Time: ${times.join(", ")}.`);
    return { url: target.url, publishable, secret };
  } finally {
    process.off("exit", clean);
    clean();
  }
}

/** Where another app of this folder answers: Next.js allows one at a time. @param {string} root */
export function runningApp(root) {
  try {
    const { pid, appUrl } = JSON.parse(readFileSync(path.join(root, ".next/dev/lock"), "utf8"));
    process.kill(pid, 0); // stops nothing, and fails when that one is gone
    return String(appUrl);
  } catch {
    return null;
  }
}

/**
 * The app of this computer on the restored data, until Ctrl+C.
 * @param {{ url: string, publishable: string, secret: string }} access
 * @param {string} [root]
 */
export function openApp({ url, publishable, secret }, root = ROOT) {
  // Only for this run: .env.local stays on staging. Only on this computer:
  // without -H the others on the same network could open it too. And no mail:
  // the people in the backup are real.
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: publishable, SUPABASE_SERVICE_ROLE_KEY: secret, RESEND_API_KEY: "" };
  // It starts from zero: on what an earlier run had left there, the login page
  // once kept reloading. And nothing stays: it keeps the photos it has shown.
  const forget = () => rmSync(path.join(root, ".next/dev"), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  forget();
  const port = "3457";
  // A private window: an ordinary one also sends the cookies of every other
  // project on localhost, and Node refuses more than 16 KB of them (431).
  console.log(`
The last check is yours. In a private window, sign in the way you do on the live site:
  a venue   http://localhost:${port}/login
  a couple  http://localhost:${port}/couple/login
  an admin  http://admin.localhost:${port}/login
When you have seen the data and a photo, press Ctrl+C here.
`);
  const app = spawn(process.execPath, [path.join(root, "node_modules/next/dist/bin/next"), "dev", "-H", "localhost", "-p", port], { cwd: root, env, stdio: "inherit" });
  let stopped = false;
  // Ctrl+C, or the window is closed: the app stops first, then its copies go.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.removeAllListeners(signal).on(signal, () => {
      stopped = true;
      app.kill();
    });
  }
  app.on("exit", () => {
    forget();
    console.log(
      stopped
        ? "\nThe app is stopped and the local copies are deleted. Now delete the drill project in Supabase, and the archive in Downloads."
        : "\nThe app ended by itself, the reason is above. The database and the files did pass. The same command again goes on from the files.",
    );
    process.exit(stopped ? 0 : 1);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  requireNode22();
  process.env.PATH += ":/opt/homebrew/bin:/usr/local/bin:/opt/homebrew/opt/libpq/bin";
  const absent = ["openssl", "tar", "psql"].filter((tool) => spawnSync(tool, ["--version"]).error);
  if (absent.length) {
    console.error(`Not installed: ${absent.join(", ")}. On a Mac: brew install openssl libpq`);
    process.exit(1);
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => process.exit(130));
  const terminal = openTerminal();
  try {
    const access = await restoreDrill({
      archive: process.argv[2] ?? "",
      address: process.argv[3],
      ask: terminal.ask,
      say: console.log,
      passwordProblem,
      open: (project) => {
        // Every question is answered; from here Ctrl+C stops the work itself.
        terminal.close();
        return hostedProject(project);
      },
    });
    if (access) {
      const other = runningApp(ROOT);
      if (other) console.log(`\nNow stop "npm run dev": it answers at ${other}, on staging. The drill then starts the app itself, on the restored data.`);
      while (runningApp(ROOT)) await wait(1000);
      openApp(access);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    terminal.close();
  }
}
