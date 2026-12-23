// @vitest-environment node
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { restoreDrill, runningApp } from "../../../scripts/backup/restore-drill.mjs";

// scripts/backup/restore-drill.mjs with a real archive, made the way the
// nightly job makes it, and an in-memory stand-in for the empty project. What
// matters: it passes only when every table has all its rows and every file is the
// same as in the archive, it never touches production, and nothing decrypted
// stays behind.

const DRILL = "abcdefghijklmnopqrst";
const PRODUCTION = "vltzigldrqcvkxwylzbx";
const pooler = (ref: string) => `postgresql://postgres.${ref}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`;

const KEY = "the-key-of-the-backups";
const PASSWORD = "the-database-password";
const PUBLISHABLE = "sb_publishable_of-the-drill";
const SECRET = "sb_secret_of-the-drill";

const DUMP = String.raw`SET session_replication_role = replica;

COPY "auth"."users" ("id", "email") FROM stdin;
u1	ana@example.com
u2	marko@example.com
\.

COPY "auth"."oauth_clients" ("id") FROM stdin;
\.

COPY "public"."venues" ("id", "name") FROM stdin;
v1	Sala
\.

COPY "public"."events" ("id") FROM stdin;
e1
e2
\.

COPY "public"."event_guests" ("id", "message") FROM stdin;
g1	two` + "\u2028" + String.raw`lines
g2	COPY "public"."venues" ("id") FROM stdin;
g3	\N
\.

COPY "public"."reservations" ("id") FROM stdin;
\.

COPY "supabase_functions"."hooks" ("id") FROM stdin;
7
COPY "public"."venues" ("id") FROM stdin;
\.

COPY "storage"."objects" ("id") FROM stdin;
o1
o2
\.
`;
const RESTORED = { "auth.users": 2, "public.venues": 1, "public.events": 2, "public.event_guests": 3, "public.reservations": 0, "storage.objects": 2 };
/** What the migrations leave behind. */
const EMPTY = { "auth.users": 0, "public.venues": 0, "public.events": 0, "public.event_guests": 0, "public.reservations": 0, "storage.objects": 0 };

let folder: string;
let archive: string;
let decrypted: string;
/** null: the project has no tables yet. */
let database: Record<string, number> | null;
/** The migrations bring jobs that delete expired rows every hour. */
let jobs: boolean;
let steps: string[];
let answers: string[];
let asked: string[];
let said: string[];
/** Replaces one part of the project. */
let broken: Partial<ReturnType<typeof project>>;

const stored = () => path.join(folder, "stored");
const project = () => ({
  rows: async (names: string[]): Promise<Record<string, number>> =>
    Object.fromEntries(names.filter((name) => database && name in database).map((name) => [name, database![name]])),
  unknown: (async () => []) as (tables: { name: string; columns: string[] }[]) => Promise<string[]>,
  push: () => {
    steps.push("migrations");
    database = { ...EMPTY };
    jobs = true;
    return true;
  },
  stopJobs: async () => {
    jobs = false;
    return [];
  },
  restore: (backup: string) => {
    steps.push("data");
    expect(readdirSync(backup)).toContain("data.sql.gz");
    database = { ...RESTORED };
    return true;
  },
  upload: (storage: string) => {
    steps.push("files up");
    cpSync(storage, stored(), { recursive: true });
    return true;
  },
  download: (to: string) => {
    steps.push("files down");
    cpSync(stored(), to, { recursive: true });
    return true;
  },
});

const run = (address?: string) =>
  restoreDrill({
    archive,
    address,
    say: (line: string) => void said.push(line),
    ask: async (question: string) => {
      asked.push(question);
      const answer = answers.shift();
      if (answer === undefined) throw new Error("No answer.");
      return answer;
    },
    passwordProblem: async (_address: string, password: string) => (password === PASSWORD ? null : "password authentication failed"),
    open: () => ({ ...project(), ...broken }),
  });
const output = () => said.join("\n");

beforeEach(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), "restore-drill-test-"));
  archive = path.join(folder, "backup-2026-12-23T0740Z.tar.gz.enc");
  decrypted = path.join(folder, "tmp");
  mkdirSync(decrypted);
  vi.stubEnv("TMPDIR", decrypted);

  const storage = path.join(folder, "source/backup/storage");
  mkdirSync(path.join(storage, "event-media/e1"), { recursive: true });
  writeFileSync(path.join(storage, "event-media/e1/photo.jpg"), "a photo");
  writeFileSync(path.join(storage, "event-media/e1/video.mp4"), Buffer.alloc(3 * 1024 * 1024, 7));
  writeFileSync(
    path.join(storage, "index.json"),
    JSON.stringify({ "menu-item-photos": {}, "event-media": { "e1/photo.jpg": { type: "image/jpeg", cache: "no-cache" }, "e1/video.mp4": { type: "video/mp4", cache: "no-cache" } } }),
  );
  writeFileSync(path.join(folder, "source/backup/data.sql.gz"), gzipSync(DUMP));
  execFileSync("bash", ["-c", 'tar -czf - backup | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:KEY -out "$1"', "bash", archive], {
    cwd: path.join(folder, "source"),
    env: { ...process.env, KEY },
  });

  database = null;
  jobs = false;
  steps = [];
  answers = [KEY, PASSWORD, PUBLISHABLE, SECRET];
  asked = [];
  said = [];
  broken = {};
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== `${DRILL}.supabase.co`) throw new Error(`The script called ${url.hostname}`);
    const known = [PUBLISHABLE, SECRET].includes(new Headers(init?.headers).get("apikey") ?? "");
    return new Response(JSON.stringify(known ? { code: "PGRST205", message: "Could not find the table" } : { message: "Invalid API key" }), { status: known ? 404 : 401 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true });
});

describe("restore-drill.mjs, the archive alone", () => {
  it("opens it and says what is in it, before there is any project", async () => {
    answers = [KEY];
    await run();

    expect(output()).toContain("venues 1, events 2, event_guests 3, reservations 0, users 2");
    expect(output()).toContain("Files: 2, 3 MB. The largest: 3 MB.");
    expect(asked).toHaveLength(1);
    expect(steps).toEqual([]);
  });

  it("asks again when it is another key, and says how much of it arrived: it is typed blind", async () => {
    answers = ["another-key", KEY];
    await run();

    expect(output()).toContain("This is not the key of this archive (11 characters).");
    expect(output()).toContain("venues 1");
  });

  it("does not blame the key for an incomplete download", async () => {
    writeFileSync(archive, readFileSync(archive).subarray(0, 2000));
    answers = [KEY, KEY];

    await expect(run()).rejects.toThrow("The key is right, but the archive is not complete. Download it again.");
    expect(asked).toHaveLength(1);
    expect(readdirSync(decrypted)).toEqual([]);
  });

  it("says when a file is too big for a Free project", async () => {
    const video = path.join(folder, "source/backup/storage/event-media/e1/video.mp4");
    writeFileSync(video, Buffer.alloc(51 * 1024 * 1024));
    execFileSync("bash", ["-c", 'tar -czf - backup | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:KEY -out "$1"', "bash", archive], {
      cwd: path.join(folder, "source"),
      env: { ...process.env, KEY },
    });
    answers = [KEY];
    await run();

    expect(output()).toMatch(/The largest: 51 MB\.\n.*Free project.*Global file size limit/);
  });

  it("needs the archive, not some other file", async () => {
    archive = path.join(folder, "source/backup/data.sql.gz");

    await expect(run()).rejects.toThrow(/tar\.gz\.enc/);
    expect(asked).toEqual([]);
  });
});

describe("restore-drill.mjs, into the empty project", () => {
  it("puts the migrations, the data and the files in, and compares all of it with the archive", async () => {
    const access = await run(pooler(DRILL));

    expect(steps).toEqual(["migrations", "data", "files up", "files down"]);
    // It counts the rows and compares the files byte for byte: it says no more than that.
    expect(said.at(-1)).toMatch(/^Passed: .*\. All 6 tables have as many rows as in the archive, and all 2 files are the same\. Time: /);
    expect(output()).toContain("supabase_functions.hooks");
    expect(access).toEqual({ url: `https://${DRILL}.supabase.co`, publishable: PUBLISHABLE, secret: SECRET });
  });

  it("says how long the files can take before it sends them", async () => {
    broken = {
      upload: (storage) => {
        expect(said.at(-1)).toBe("Files: 3 MB to the project, then back. About 1 min on a slow connection.");
        return project().upload(storage);
      },
    };
    await run(pooler(DRILL));

    expect(said.at(-1)).toMatch(/^Passed/);
  });

  it("refuses production before it asks for anything", async () => {
    await expect(run(pooler(PRODUCTION))).rejects.toThrow(/production/);

    expect(asked).toEqual([]);
    expect(steps).toEqual([]);
  });

  it("refuses a project with other venues in it, staging too", async () => {
    database = { ...RESTORED, "public.events": 40 };

    await expect(run(pooler(DRILL))).rejects.toThrow(/empty project/);
    expect(steps).toEqual([]);
  });

  it("goes on with the files when the project already holds this backup", async () => {
    database = { ...RESTORED };
    await run(pooler(DRILL));

    expect(steps).toEqual(["files up", "files down"]);
    expect(said.at(-1)).toMatch(/^Passed/);
  });

  it("goes on after a break too: no job has deleted expired rows meanwhile", async () => {
    broken = { upload: () => false };
    await expect(run(pooler(DRILL))).rejects.toThrow();
    if (jobs) database!["public.event_guests"] = 2;

    broken = {};
    answers = [KEY, PASSWORD, PUBLISHABLE, SECRET];
    await run(pooler(DRILL));
    expect(said.at(-1)).toMatch(/^Passed/);
  });

  it("goes on when the project does not let it switch the jobs off", async () => {
    broken = { stopJobs: () => Promise.reject(new Error("permission denied for function alter_job")) };
    await run(pooler(DRILL));

    expect(output()).toContain("The jobs of the database stay on: permission denied for function alter_job.");
    expect(output()).toContain("Passed");
  });

  it("names everything the project does not know, and loads nothing", async () => {
    broken = {
      unknown: async (tables) => {
        expect(tables.find((table) => table.name === "auth.users")?.columns).toEqual(["id", "email"]);
        expect(tables.map((table) => table.name)).not.toContain("supabase_functions.hooks");
        expect(tables.map((table) => table.name)).not.toContain("auth.oauth_clients");
        return ["auth.users.new_one", "auth.users.another"];
      },
    };

    await expect(run(pooler(DRILL))).rejects.toThrow(/auth\.users\.new_one\n.*auth\.users\.another/);
    expect(steps).toEqual(["migrations"]);
  });

  it.each([
    ["fewer rows", { ...RESTORED, "public.event_guests": 2 }, /public\.event_guests: 3 in the archive, 2 in the project/],
    ["rows in a table that was empty", { ...RESTORED, "public.reservations": 1 }, /public\.reservations: 0 in the archive, 1 in the project/],
  ])("does not pass with %s", async (_what, rows, message) => {
    broken = {
      restore: () => {
        database = rows;
        return true;
      },
    };

    await expect(run(pooler(DRILL))).rejects.toThrow(message);
    expect(output()).not.toContain("Passed");
  });

  it.each([
    ["changed", () => appendFileSync(path.join(stored(), "event-media/e1/photo.jpg"), "!"), /event-media\/e1\/photo\.jpg/],
    ["lost", () => rmSync(path.join(stored(), "event-media/e1/video.mp4")), /event-media\/e1\/video\.mp4/],
    ["given back as another type", () => writeFileSync(path.join(stored(), "index.json"), readFileSync(path.join(stored(), "index.json"), "utf8").replace("image/jpeg", "text/plain")), /event-media\/e1\/photo\.jpg/],
  ])("does not pass with a file that was %s", async (_what, spoil, message) => {
    broken = {
      download: (to) => {
        spoil();
        cpSync(stored(), to, { recursive: true });
        return true;
      },
    };

    await expect(run(pooler(DRILL))).rejects.toThrow(message);
    expect(output()).not.toContain("Passed");
  });

  it("knows the two ways Supabase writes that a file is not cached", async () => {
    broken = {
      download: (to) => {
        cpSync(stored(), to, { recursive: true });
        const index = path.join(to, "index.json");
        writeFileSync(index, readFileSync(index, "utf8").replaceAll("no-cache", "max-age=0"));
        return true;
      },
    };
    await run(pooler(DRILL));

    expect(said.at(-1)).toMatch(/^Passed/);
  });

  it.each(["push", "restore", "upload", "download"] as const)("stops when %s fails", async (part) => {
    broken = { [part]: () => false };

    await expect(run(pooler(DRILL))).rejects.toThrow(/the reason is above/);
    expect(output()).not.toContain("Passed");
  });

  it("leaves nothing decrypted behind, whether it passes or fails", async () => {
    broken = {
      upload: (storage) => {
        expect(readdirSync(decrypted)).toHaveLength(1);
        return project().upload(storage);
      },
    };
    await run(pooler(DRILL));
    expect(readdirSync(decrypted)).toEqual([]);

    answers = [KEY, PASSWORD, PUBLISHABLE, SECRET];
    broken = { download: () => false };
    await expect(run(pooler(DRILL))).rejects.toThrow();
    expect(readdirSync(decrypted)).toEqual([]);
  });

  it("never prints a key, a password or a row", async () => {
    answers = ["another-key", KEY, "wrong-password", PASSWORD, SECRET, PUBLISHABLE, "sb_secret_of-staging", SECRET];
    await run(pooler(DRILL));

    const printed = [...said, ...asked].join("\n");
    for (const value of ["another-key", KEY, "wrong-password", PASSWORD, PUBLISHABLE, SECRET, "of-staging", "ana@example.com", "Sala"]) expect(printed).not.toContain(value);
  });

  it("stops from the terminal too, with a failing exit code", () => {
    const { status, stderr } = spawnSync(process.execPath, [path.resolve("scripts/backup/restore-drill.mjs"), archive, pooler(PRODUCTION)], { encoding: "utf8" });

    expect(status).toBe(1);
    expect(stderr).toMatch(/production/);
  });
});

describe("restore-drill.mjs, the app at the end", () => {
  const lock = (pid: number) => {
    mkdirSync(path.join(folder, ".next/dev"), { recursive: true });
    writeFileSync(path.join(folder, ".next/dev/lock"), JSON.stringify({ pid, appUrl: "http://localhost:3000" }));
  };

  it("sees another one running here, which would show staging instead", () => {
    lock(process.pid);
    expect(runningApp(folder)).toBe("http://localhost:3000");
  });

  it("is not held up by one that is gone", () => {
    expect(runningApp(folder)).toBeNull();
    lock(spawnSync("true").pid);
    expect(runningApp(folder)).toBeNull();
  });

  const alive = (pid: number) => spawnSync("kill", ["-0", String(pid)]).status === 0;

  /** The end of the drill, with a stand-in for Next.js that says how it was started. */
  async function started() {
    const bin = path.join(folder, "node_modules/next/dist/bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      path.join(bin, "next"),
      `require("node:fs").mkdirSync(".next/dev/cache/images", { recursive: true });
       const { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: publishable, SUPABASE_SERVICE_ROLE_KEY: secret, RESEND_API_KEY: mail } = process.env;
       console.log(JSON.stringify({ pid: process.pid, options: process.argv.slice(2).join(" "), url, publishable, secret, mail }));
       setInterval(() => {}, 1000);`,
    );
    const access = { url: "https://drill.example.com", publishable: PUBLISHABLE, secret: SECRET };
    const code = `import { openApp } from ${JSON.stringify(path.resolve("scripts/backup/restore-drill.mjs"))}; openApp(${JSON.stringify(access)}, ${JSON.stringify(folder)});`;
    const drill = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, RESEND_API_KEY: "re_from-this-computer" } });
    const lines: string[] = [];
    for await (const line of createInterface({ input: drill.stdout })) {
      lines.push(line);
      if (line.startsWith("{")) break;
    }
    const app = JSON.parse(lines.pop() ?? "{}");
    onTestFinished(() => {
      drill.kill("SIGKILL");
      if (alive(app.pid)) process.kill(app.pid, "SIGKILL");
    });
    return { drill, app, before: lines.join("\n") };
  }

  it("answers only on this computer, on the drill project, and sends no mail", async () => {
    const { app } = await started();

    expect(app).toMatchObject({ options: "dev -H localhost -p 3457", url: "https://drill.example.com", publishable: PUBLISHABLE, secret: SECRET, mail: "" });
  });

  it("says where a venue, a couple and an admin sign in", async () => {
    const { app, before } = await started();
    const port = app.options.split(" ").at(-1);

    expect(before.match(/http:\S+/g)).toEqual([`http://localhost:${port}/login`, `http://localhost:${port}/couple/login`, `http://admin.localhost:${port}/login`]);
    expect(before).toContain("private window");
  });

  it.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("stops with the drill and leaves no photo it has shown, also when the window is closed (%s)", async (signal) => {
    const { drill, app } = await started();
    expect(existsSync(path.join(folder, ".next/dev"))).toBe(true);
    drill.kill(signal);
    const [code] = await once(drill, "exit");

    expect(code).toBe(0);
    expect(existsSync(path.join(folder, ".next/dev"))).toBe(false);
    expect(alive(app.pid)).toBe(false);
  });

  it("does not call it a success when the app ends by itself", async () => {
    const { drill, app } = await started();
    process.kill(app.pid);
    const [code] = await once(drill, "exit");

    expect(code).toBe(1);
    expect(existsSync(path.join(folder, ".next/dev"))).toBe(false);
  });
});
