// What the scripts that fill a hosted Supabase project share: its address, the
// hidden questions in the terminal and the migrations (setup-staging.mjs,
// backup/restore-drill.mjs). Production is refused here, for all of them.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const PRODUCTION = "vltzigldrqcvkxwylzbx";
// What a key the project knows may still answer: an empty project has no
// tables yet, and a visitor may not read venues.
const KEY_WORKS = ["PGRST205", "42501"];
export const ROOT = path.resolve(import.meta.dirname, "..");
// Proves that the server at the other end is Supabase.
const CERTIFICATE = path.join(ROOT, "scripts/supabase-root-ca.crt");

/** @typedef {{ ask: (question: string) => Promise<string>, say: (line: string) => void }} Terminal */

/** @param {string} address Connect → Session pooler, as the dashboard shows it */
export function readAddress(address) {
  const [, ref, password, host] =
    /^postgres(?:ql)?:\/\/postgres\.([a-z0-9]{20})(?::([^@]*))?@([\w-]+\.pooler\.supabase\.com):5432\/postgres$/.exec(address.trim()) ?? [];
  if (!ref) {
    throw new Error("Give the address from Connect → Session pooler in that project: postgresql://postgres.<project>@<host>.pooler.supabase.com:5432/postgres");
  }
  if (ref === PRODUCTION) throw new Error("This is the production project. Nothing was done.");
  if (password && !/^\[.*\]$/.test(password)) {
    throw new Error("Give the address without the password: a command stays in the terminal's history. The script asks for it.");
  }
  return { ref, url: `https://${ref}.supabase.co`, database: `postgresql://postgres.${ref}@${host}:5432/postgres` };
}

/**
 * @param {string} url
 * @param {string} key
 */
export const connect = (url, key) => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/**
 * @param {Terminal} terminal
 * @param {string} question
 * @param {(answer: string) => string | null | Promise<string | null>} problemWith
 */
export async function askUntilRight({ ask, say }, question, problemWith) {
  for (;;) {
    const answer = await ask(question);
    const problem = answer ? await problemWith(answer) : "Nothing was received.";
    if (!problem) {
      say("Accepted.");
      return answer;
    }
    say(`${problem} Try again, or stop with Ctrl+C.`);
  }
}

/**
 * The database password and the two API keys, each checked against that project.
 * @param {Terminal & { passwordProblem: (address: string, password: string) => Promise<string | null> }} terminal
 * @param {{ ref: string, url: string, database: string }} project
 */
export async function askForAccess({ ask, say, passwordProblem }, { ref, url, database }) {
  const askKey = (/** @type {string} */ name, /** @type {string} */ prefix) =>
    askUntilRight({ ask, say }, `${name} key, starts with ${prefix}`, async (key) => {
      if (!key.startsWith(prefix)) return `That one does not start with ${prefix}.`;
      const { error } = await connect(url, key).from("venues").select("id");
      return error && !KEY_WORKS.includes(error.code) ? `The project ${ref} answers: ${error.message}.` : null;
    });
  const password = await askUntilRight({ ask, say }, "Database password", (answer) => passwordProblem(database, answer));
  const publishable = await askKey("Publishable", "sb_publishable_");
  const secret = await askKey("Secret", "sb_secret_");
  return { password, publishable, secret };
}

/**
 * @param {string} address
 * @param {string} password
 * @param {string} [text]
 * @param {unknown[]} [values]
 */
export async function query(address, password, text = "select 1", values = []) {
  const { hostname: host, port, username: user } = new URL(address);
  const client = new pg.Client({ host, port: Number(port), user, password, database: "postgres", ssl: { ca: readFileSync(CERTIFICATE, "utf8") } });
  try {
    await client.connect();
    return (await client.query(text, values)).rows;
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * @param {string} address
 * @param {string} password
 */
export async function passwordProblem(address, password) {
  return query(address, password).then(
    () => null,
    (error) => `The database answers: ${error instanceof Error ? error.message : error}.`,
  );
}

/** The address for a tool that takes one: it checks the server's certificate too. @param {string} address */
export const verified = (address) => `${address}?sslmode=verify-full&sslrootcert=${encodeURIComponent(CERTIFICATE)}`;

/**
 * Applies every migration the project does not have yet.
 * @param {string} address
 * @param {string} password
 * @param {string[]} [more]
 */
export function pushMigrations(address, password, more = []) {
  const args = ["db", "push", "--db-url", verified(address), "--yes", "--agent", "no", ...more];
  const env = { ...process.env, PGPASSWORD: password };
  return spawnSync(path.join(ROOT, "node_modules/.bin/supabase"), args, { cwd: ROOT, env, stdio: ["ignore", "inherit", "inherit"] }).status === 0;
}

/** The terminal while it asks: from here until close(), nothing typed or pasted is shown. */
export function openTerminal() {
  const invisible = new Writable({ write: (_chunk, _encoding, done) => done() });
  const terminal = createInterface({ input: process.stdin, output: invisible, terminal: true, historySize: 0 });
  terminal.on("SIGINT", () => {
    console.error("\nStopped. Nothing was done.");
    process.exit(130);
  });
  const lines = terminal[Symbol.asyncIterator]();
  return {
    /** @param {string} question */
    async ask(question) {
      process.stdout.write(`${question} (stays invisible, then Enter): `);
      const { value, done } = await lines.next();
      process.stdout.write("\n");
      if (done) throw new Error("Stopped. Nothing was done.");
      return String(value).trim();
    },
    close: () => terminal.close(),
  };
}

export function requireNode22() {
  if (Number(process.versions.node.split(".")[0]) >= 22) return;
  console.error(`Node 22 is needed (.nvmrc). This terminal runs ${process.version}.`);
  process.exit(1);
}
