// Fills the staging project and points .env.local at it, so development on this
// computer never touches production (DATA-010, docs/production/ENVIRONMENTS.md).
//
//   node scripts/setup-staging.mjs "<address>"
//
// The address is Connect → Session pooler in the staging project. The database
// password and the two API keys are asked for and checked against that project;
// none of them is shown or put on a command line. Safe to run again: only new
// migrations are applied, and the invented data is loaded once.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { askForAccess, connect, openTerminal, passwordProblem, pushMigrations, readAddress, requireNode22, ROOT } from "./supabase-project.mjs";

// From supabase/seed.sql.
const DEMO = { venue: "d0000000-0000-4000-8000-0000000000a1", email: "demo@example.com", password: "demo-password-123" };

/**
 * @param {{
 *   address: string,
 *   envPath: string,
 *   ask: (question: string) => Promise<string>,
 *   passwordProblem: (address: string, password: string) => Promise<string | null>,
 *   push: (address: string, password: string) => boolean,
 *   say: (line: string) => void,
 *   retryMs?: number,
 * }} options
 */
export async function setUpStaging({ address, envPath, ask, passwordProblem, push, say, retryMs = 2000 }) {
  const project = readAddress(address);
  const { ref, url, database } = project;
  const { password, publishable, secret } = await askForAccess({ ask, say, passwordProblem }, project);

  const { data: venues } = await connect(url, secret).from("venues").select("id");
  if (venues?.length && !venues.some((venue) => venue.id === DEMO.venue)) {
    throw new Error("This project holds venues, but not the demo one: it is not the staging project. Nothing was done.");
  }

  say(`Filling ${ref}: every migration, then the invented data. This can take a few minutes.`);
  if (!push(database, password)) {
    throw new Error("The project was not filled, the reason is above. .env.local was not changed. The same command can be run again.");
  }

  /** What does not work yet the way the app uses it, or null. */
  async function missing() {
    const server = await connect(url, secret).from("venues").select("id");
    if (server.error) return server.error.message;
    if (!server.data.some((venue) => venue.id === DEMO.venue)) return "the demo venue is not there";
    const browser = connect(url, publishable);
    const { error } = await browser.auth.signInWithPassword({ email: DEMO.email, password: DEMO.password });
    if (error) return `the demo login: ${error.message}`;
    const own = await browser.from("venues").select("id");
    if (own.error) return `the demo login: ${own.error.message}`;
    return own.data.length === 1 && own.data[0].id === DEMO.venue ? null : "the demo login does not see its own venue";
  }
  // The API notices new tables a moment after they are made.
  let problem = await missing();
  for (let tries = 0; problem && tries < 10; tries++) {
    await sleep(retryMs);
    problem = await missing();
  }
  if (problem) throw new Error(`The project was filled but does not work yet: ${problem}. .env.local was not changed.`);

  // A fresh file: whatever else the old one held may have come from production.
  const values = { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: publishable, SUPABASE_SERVICE_ROLE_KEY: secret };
  const old = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const dropped = [...old.matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map((line) => line[1]).filter((name) => !(name in values));
  writeFileSync(
    envPath,
    "# The staging project, written by scripts/setup-staging.mjs. Production keys\n# never go here (DATA-010, docs/production/ENVIRONMENTS.md).\n" +
      Object.entries(values)
        .map(([name, value]) => `${name}=${value}\n`)
        .join(""),
  );
  say(`Done. The app on this computer now uses ${url}.`);
  if (dropped.length) say(`Not carried over from the old .env.local: ${dropped.join(", ")}.`);
  say("Start it with `npm run dev`. The demo logins are at the top of supabase/seed.sql.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  requireNode22();
  const terminal = openTerminal();
  try {
    await setUpStaging({
      address: process.argv[2] ?? "",
      envPath: path.join(ROOT, ".env.local"),
      ask: terminal.ask,
      passwordProblem,
      push: (address, password) => {
        // Every question is answered; from here Ctrl+C stops the push itself.
        terminal.close();
        return pushMigrations(address, password, ["--include-seed"]);
      },
      say: console.log,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    terminal.close();
  }
}
