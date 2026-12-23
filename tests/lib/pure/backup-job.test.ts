// @vitest-environment node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The first check of the nightly backup (.github/workflows/backup.yml), run the
// way GitHub runs it. An archive locked with something that is not the key looks
// like a good backup until the day it is needed.

const [, check] = /- name: All backup secrets are set\n[\s\S]*?run: \|\n([\s\S]*?)\n {6}- name:/.exec(readFileSync(".github/workflows/backup.yml", "utf8"))!;

const KEY = "Zk3+q/8abcDEF0123456789+/abcdefghijklmnopqrstuvwxyzABCDEFGHIJ+/x";
const SECRETS = { SUPABASE_ACCESS_TOKEN: "a", SUPABASE_DB_PASSWORD: "b", BACKUP_ENCRYPTION_KEY: KEY, AWS_ACCESS_KEY_ID: "c", AWS_SECRET_ACCESS_KEY: "d", R2_ENDPOINT: "e", R2_BUCKET: "f" };
const run = (secrets: Record<string, string>) => {
  const { status, stdout, stderr } = spawnSync("bash", ["-e", "-c", check], { env: { NODE_ENV: "test", PATH: process.env.PATH, ...SECRETS, ...secrets }, encoding: "utf8" });
  return { status, output: stdout + stderr };
};

describe("the nightly backup", () => {
  it("starts with all secrets and a key from openssl rand -base64 48", () => {
    expect(run({})).toEqual({ status: 0, output: "" });
  });

  it("names a secret that is not set", () => {
    const { status, output } = run({ SUPABASE_DB_PASSWORD: "", R2_BUCKET: "" });

    expect(status).toBe(1);
    expect(output).toContain("Not set: SUPABASE_DB_PASSWORD R2_BUCKET");
  });

  it.each(["some other text that was in the clipboard when the key was entered", "too-short", `${KEY}\n`])("does not lock a backup with something else in place of the key: %j", (wrong) => {
    const { status, output } = run({ BACKUP_ENCRYPTION_KEY: wrong });

    expect(status).toBe(1);
    expect(output).toContain("BACKUP_ENCRYPTION_KEY");
    expect(output).not.toContain(wrong.trim());
  });
});
