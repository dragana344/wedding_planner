// @vitest-environment node
import { execFile } from "node:child_process";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/make-admin.mjs, run for real against an in-memory stand-in for
// Supabase Auth and the one table it reads. Sign-up is public, so anyone may
// already own an account under the future admin's address: becoming an admin
// must lock them out. The same against real Auth:
// tests/supabase/make_admin_script.test.ts.

type Account = { id: string; email: string; password: string | null; app_metadata: Record<string, unknown> };

const OWNER = "owner@example.test";
const OWNER_ID = "11111111-1111-4111-8111-111111111111";
let accounts: Account[];
let staff: string[];
let mailWorks: boolean;
let server: Server;
let url: string;

async function json(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) body += chunk;
  return body ? JSON.parse(body) : {};
}

beforeEach(async () => {
  accounts = [];
  staff = [];
  mailWorks = true;
  server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url!, "http://auth.test");
    const body = await json(request);
    const answer = (status: number, data: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };
    if (pathname === "/auth/v1/admin/users" && request.method === "GET") return answer(200, { users: accounts });
    if (pathname === "/auth/v1/admin/users" && request.method === "POST") {
      const created = { id: OWNER_ID, email: body.email as string, password: (body.password as string) ?? null, app_metadata: (body.app_metadata as Account["app_metadata"]) ?? {} };
      accounts.push(created);
      return answer(200, created);
    }
    const account = accounts.find((a) => pathname === `/auth/v1/admin/users/${a.id}`);
    if (account && request.method === "PUT") {
      if (typeof body.password === "string") account.password = body.password;
      Object.assign(account.app_metadata, body.app_metadata);
      return answer(200, account);
    }
    if (pathname === "/rest/v1/venue_staff") return answer(200, staff.filter((id) => searchParams.get("user_id") === `eq.${id}`).map(() => ({ venue_id: "v1" })));
    if (pathname === "/auth/v1/recover") return mailWorks ? answer(200, {}) : answer(500, { msg: "Error sending recovery email" });
    return answer(404, { msg: `unexpected ${request.method} ${pathname}` });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => new Promise((resolve) => server.close(resolve)));

function makeAdmin(email: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [path.resolve(__dirname, "../../../scripts/make-admin.mjs"), email],
      { env: { PATH: process.env.PATH, NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "service-role-key", NODE_ENV: "test" } },
      (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });
}

const opens = (password: string) => accounts.some((a) => a.email === OWNER && a.password === password);
const printedPassword = (output: string) => output.match(/one-time password[^:]*: (\S+)/i)?.[1] ?? "";

describe("make-admin.mjs", () => {
  it("gives an account someone else may have opened a new password together with the admin role", async () => {
    accounts.push({ id: OWNER_ID, email: OWNER, password: "password-of-a-stranger", app_metadata: { provider: "email" } });

    const { code, output } = await makeAdmin("Owner@Example.test");

    expect(code, output).toBe(0);
    expect(opens("password-of-a-stranger")).toBe(false);
    expect(printedPassword(output)).toHaveLength(16);
    expect(opens(printedPassword(output))).toBe(true);
    expect(accounts[0].app_metadata).toEqual({ provider: "email", role: "platform_admin", must_change_password: true });
  });

  it("creates a missing account that must pick its own password first", async () => {
    const { code, output } = await makeAdmin(OWNER);

    expect(code, output).toBe(0);
    expect(opens(printedPassword(output))).toBe(true);
    expect(accounts[0].app_metadata).toEqual({ role: "platform_admin", must_change_password: true });
    expect(output).toContain("Next: sign in at admin.<domain>/login and set your own password.\n");
  });

  it("still leaves the operator a way in when the password link cannot be emailed", async () => {
    mailWorks = false;
    const { code, output } = await makeAdmin(OWNER);

    expect(code, output).toBe(0);
    expect(output).toContain("Error sending recovery email");
    expect(opens(printedPassword(output))).toBe(true);
  });

  it("does not touch an account that is already an admin", async () => {
    accounts.push({ id: OWNER_ID, email: OWNER, password: "their-own-password", app_metadata: { role: "platform_admin" } });

    const { code, output } = await makeAdmin(OWNER);

    expect(code).toBe(1);
    expect(output).toContain("already a platform admin");
    expect(opens("their-own-password")).toBe(true);
  });

  it("refuses a venue's login and leaves its password alone", async () => {
    accounts.push({ id: OWNER_ID, email: OWNER, password: "venue-password", app_metadata: {} });
    staff.push(OWNER_ID);

    const { code } = await makeAdmin(OWNER);

    expect(code).toBe(1);
    expect(opens("venue-password")).toBe(true);
    expect(accounts[0].app_metadata).toEqual({});
  });
});
