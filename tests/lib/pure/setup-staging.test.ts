// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setUpStaging } from "../../../scripts/setup-staging.mjs";

// scripts/setup-staging.mjs against an in-memory stand-in for the hosted
// project. What matters: it can never run on production, a key of another
// project never gets through, and .env.local changes only after the staging
// project works the way the app uses it.

const STAGING = "abcdefghijklmnopqrst";
const PRODUCTION = "vltzigldrqcvkxwylzbx";
const pooler = (user: string) => `postgresql://postgres.${user}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`;

const PASSWORD = "the-database-password";
const PUBLISHABLE = "sb_publishable_of-staging";
const SECRET = "sb_secret_of-staging";
const PRODUCTION_SECRET = "sb_secret_of-production";
const DEMO_VENUE = "d0000000-0000-4000-8000-0000000000a1";

const OLD_ENV = `# mine
NEXT_PUBLIC_SUPABASE_URL=https://${PRODUCTION}.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY="sb_publishable_of-production"
SUPABASE_SERVICE_ROLE_KEY=${PRODUCTION_SECRET}
VERCEL_OIDC_TOKEN=old-token
`;

let folder: string;
let envPath: string;
/** null: the project is still empty, its API knows no tables. */
let venues: string[] | null;
let demoLogin: boolean;
/** Calls the API still answers from before the tables were made. */
let staleAnswers: number;
let answers: string[];
let asked: string[];
let said: string[];
let pushes: { address: string; password: string }[];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function project(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  if (url.hostname !== `${STAGING}.supabase.co`) throw new Error(`The script called ${url.hostname}`);
  const headers = new Headers(init?.headers);
  const key = headers.get("apikey");
  if (key !== PUBLISHABLE && key !== SECRET) return json(401, { message: "Invalid API key", hint: "Double check your API key." });

  if (url.pathname === "/auth/v1/token") {
    const { email, password } = JSON.parse(String(init?.body));
    if (!demoLogin || email !== "demo@example.com" || password !== "demo-password-123") return json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
    return json(200, { access_token: "demo-session", token_type: "bearer", expires_in: 3600, refresh_token: "r", user: { id: "u1", email } });
  }
  if (url.pathname === "/rest/v1/venues") {
    if (venues === null || staleAnswers-- > 0) return json(404, { code: "PGRST205", message: "Could not find the table 'public.venues' in the schema cache" });
    const bearer = headers.get("authorization")?.replace("Bearer ", "");
    if (bearer === SECRET) return json(200, venues.map((id) => ({ id })));
    if (bearer === "demo-session") return json(200, venues.filter((id) => id === DEMO_VENUE).map((id) => ({ id })));
    return json(401, { code: "42501", message: "permission denied for table venues" });
  }
  return json(404, { message: `unexpected ${url.pathname}` });
}

/** The person in the terminal, the database and the Supabase CLI. */
const run = (address = pooler(STAGING), push?: () => boolean) =>
  setUpStaging({
    address,
    envPath,
    retryMs: 0,
    say: (line: string) => void said.push(line),
    ask: async (question: string) => {
      asked.push(question);
      const answer = answers.shift();
      if (answer === undefined) throw new Error("No answer.");
      return answer;
    },
    passwordProblem: async (_address: string, password: string) => (password === PASSWORD ? null : "password authentication failed"),
    push: (to: string, password: string) => {
      pushes.push({ address: to, password });
      if (push) return push();
      venues = [DEMO_VENUE];
      demoLogin = true;
      return true;
    },
  });

const env = () => readFileSync(envPath, "utf8");

beforeEach(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), "setup-staging-"));
  envPath = path.join(folder, ".env.local");
  writeFileSync(envPath, OLD_ENV);
  venues = null;
  demoLogin = false;
  staleAnswers = 0;
  answers = [PASSWORD, PUBLISHABLE, SECRET];
  asked = [];
  said = [];
  pushes = [];
  vi.stubGlobal("fetch", project);
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(folder, { recursive: true });
});

describe("setup-staging.mjs", () => {
  it("fills the empty project, then writes a fresh .env.local with only its three values", async () => {
    await run();

    expect(pushes).toEqual([{ address: pooler(STAGING), password: PASSWORD }]);
    expect(env().split("\n").filter((line) => line && !line.startsWith("#"))).toEqual([
      `NEXT_PUBLIC_SUPABASE_URL=https://${STAGING}.supabase.co`,
      `NEXT_PUBLIC_SUPABASE_ANON_KEY=${PUBLISHABLE}`,
      `SUPABASE_SERVICE_ROLE_KEY=${SECRET}`,
    ]);
    expect(env()).not.toMatch(/production-|of-production|vltzigldrqcvkxwylzbx/);
    expect(said.join("\n")).toContain("VERCEL_OIDC_TOKEN");
  });

  it("never prints a password or a key", async () => {
    answers = ["wrong", PASSWORD, SECRET, PUBLISHABLE, PRODUCTION_SECRET, SECRET];
    await run();

    const printed = [...said, ...asked].join("\n");
    for (const value of ["wrong", PASSWORD, PUBLISHABLE, SECRET, PRODUCTION_SECRET, "old-token"]) expect(printed).not.toContain(value);
  });

  it("refuses the production project before it asks for anything", async () => {
    await expect(run(pooler(PRODUCTION))).rejects.toThrow(/production/);

    expect(asked).toEqual([]);
    expect(pushes).toEqual([]);
    expect(env()).toBe(OLD_ENV);
  });

  it("takes the address the way the dashboard shows it, but none with a real password in it", async () => {
    await run(pooler(`${STAGING}:[YOUR-PASSWORD]`));
    expect(pushes[0].address).toBe(pooler(STAGING));

    await expect(run(pooler(`${STAGING}:hunter2`))).rejects.toThrow(/without the password/);
  });

  it.each([
    ["no address", ""],
    ["the direct address", `postgresql://postgres@db.${STAGING}.supabase.co:5432/postgres`],
    ["the transaction pooler", pooler(STAGING).replace("5432", "6543")],
    ["another host", pooler(STAGING).replace("pooler.supabase.com", "pooler.supabase.com.example.test")],
  ])("refuses %s", async (_what, address) => {
    await expect(run(address)).rejects.toThrow(/Session pooler/);
    expect(asked).toEqual([]);
  });

  it("asks again when the project refuses the password or a key", async () => {
    answers = ["wrong", PASSWORD, "sb_publishable_of-production", PUBLISHABLE, PRODUCTION_SECRET, SECRET];
    await run();

    expect(asked).toHaveLength(6);
    expect(pushes).toHaveLength(1);
    expect(env()).toContain(`SUPABASE_SERVICE_ROLE_KEY=${SECRET}`);
  });

  it("never takes the secret key as the public one, which ends up in every browser", async () => {
    answers = [PASSWORD, SECRET, PUBLISHABLE, PUBLISHABLE, SECRET];
    await run();

    expect(asked).toHaveLength(5);
    expect(env()).toContain(`NEXT_PUBLIC_SUPABASE_ANON_KEY=${PUBLISHABLE}\n`);
  });

  it("can run again on the filled project, also when it holds more venues by then", async () => {
    venues = [DEMO_VENUE, "a-venue-made-while-developing"];
    demoLogin = true;
    await run(undefined, () => true);

    expect(env()).toContain(PUBLISHABLE);
  });

  it("stops on a project with venues but without the demo one: a restored backup, not staging", async () => {
    venues = ["a-real-venue"];

    await expect(run()).rejects.toThrow(/not the staging project/);
    expect(pushes).toEqual([]);
    expect(env()).toBe(OLD_ENV);
  });

  it("waits for the API to see the new tables", async () => {
    await run(undefined, () => {
      venues = [DEMO_VENUE];
      demoLogin = true;
      staleAnswers = 2;
      return true;
    });

    expect(env()).toContain(PUBLISHABLE);
  });

  it("leaves .env.local as it was when a new migration fails on a project that already works", async () => {
    venues = [DEMO_VENUE];
    demoLogin = true;

    await expect(run(undefined, () => false)).rejects.toThrow(/was not filled/);
    expect(env()).toBe(OLD_ENV);
  });

  it("leaves .env.local as it was when the demo login does not work afterwards", async () => {
    await expect(
      run(undefined, () => {
        venues = [DEMO_VENUE];
        return true;
      }),
    ).rejects.toThrow(/Invalid login credentials/);
    expect(env()).toBe(OLD_ENV);
  });

  it("works on a Mac that has no .env.local yet", async () => {
    rmSync(envPath);
    await run();

    expect(env()).toContain(SECRET);
  });

  it("stops from the terminal too, with a failing exit code", async () => {
    const { code, output } = await new Promise<{ code: number; output: string }>((resolve) => {
      execFile(process.execPath, [path.resolve(__dirname, "../../../scripts/setup-staging.mjs"), pooler(PRODUCTION)], (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
      );
    });

    expect(code).toBe(1);
    expect(output).toMatch(/production/);
  });
});
