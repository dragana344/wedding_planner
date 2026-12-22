// @vitest-environment node
// The small server the Storybook scripts use to open the built stories.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveFolder } from "../../../scripts/serve-folder.mjs";

let folder: string;
let server: Server;
let base: string;

beforeAll(async () => {
  folder = mkdtempSync(path.join(tmpdir(), "serve-folder-"));
  const site = path.join(folder, "site");
  mkdirSync(site);
  writeFileSync(path.join(site, "index.html"), "<p>приказна</p>");
  writeFileSync(path.join(folder, "secret.txt"), "KEY=1");
  // Same beginning as the served folder's name, but another folder.
  mkdirSync(path.join(folder, "site-private"));
  writeFileSync(path.join(folder, "site-private", "secret.txt"), "KEY=2");
  symlinkSync(path.join(folder, "secret.txt"), path.join(site, "link.txt"));
  server = await serveFolder(site, 0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server?.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("serveFolder", () => {
  it("serves a file of the folder with its type", async () => {
    const res = await fetch(`${base}/index.html`);
    expect(res.headers.get("content-type")).toBe("text/html");
    expect(await res.text()).toBe("<p>приказна</p>");
  });

  it("answers 404 for a file that is not there", async () => {
    expect((await fetch(`${base}/nema.html`)).status).toBe(404);
  });

  it.each(["/..%2fsecret.txt", "/..%2fsite-private%2fsecret.txt", "/link.txt"])("refuses %s, which is outside the folder", async (outside) => {
    expect((await fetch(base + outside)).status).toBe(403);
  });

  it("cannot be opened from another device", () => {
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
  });
});
