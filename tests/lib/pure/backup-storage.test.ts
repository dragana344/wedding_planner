// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// scripts/backup/upload-storage.mjs and download-storage.mjs against a small
// stand-in for Supabase Storage. Hundreds of megabytes over a home connection:
// one dropped request must not end a restore, a refused file must.

let folder: string;
let server: Server;
let files: Map<string, { body: string; type: string; cache: string }>;
/** What happens to the next requests for a file: refused, or served while the line drops before the answer. */
let trouble: ("refused" | "dropped")[];

const json = (status: number, body: unknown) => ({ status, body: JSON.stringify(body), type: "application/json" });

function answer(method: string, pathname: string, headers: IncomingHttpHeaders, body: Buffer) {
  if (pathname === "/storage/v1/bucket") return json(200, [{ id: "photos" }, { id: "event-media-uploads" }]);
  if (pathname === "/storage/v1/object/list/photos") {
    const { prefix } = JSON.parse(body.toString());
    const inside = [...files].filter(([name]) => name.startsWith(prefix ? `${prefix}/` : ""));
    if (!prefix) return json(200, [...new Set(inside.map(([name]) => name.split("/")[0]))].map((name) => ({ name, id: null })));
    return json(200, inside.map(([name, file]) => ({ name: name.slice(prefix.length + 1), id: name, metadata: { mimetype: file.type, cacheControl: file.cache } })));
  }
  const name = pathname.replace("/storage/v1/object/photos/", "");
  const now = trouble.shift();
  if (now === "refused") return json(400, { statusCode: "415", error: "invalid_mime_type", message: "mime type is not supported" });
  if (method === "POST") {
    if (files.has(name) && headers["x-upsert"] !== "true") return json(400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
    files.set(name, { body: body.toString(), type: headers["content-type"]!, cache: headers["cache-control"]! });
  }
  if (now === "dropped") return null;
  return method === "POST" ? json(200, { Id: name, Key: `photos/${name}` }) : { status: 200, body: files.get(name)!.body, type: files.get(name)!.type };
}

const run = (script: string, to: string) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    const env = { ...process.env, SUPABASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x", RETRY_MS: "1" };
    execFile(process.execPath, [path.resolve("scripts/backup", script), to], { env }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, output: stdout + stderr }),
    );
  });

beforeEach(async () => {
  folder = mkdtempSync(path.join(os.tmpdir(), "backup-storage-"));
  mkdirSync(path.join(folder, "photos/e1"), { recursive: true });
  writeFileSync(path.join(folder, "photos/e1/a.jpg"), "photo a");
  writeFileSync(path.join(folder, "photos/e1/b.jpg"), "photo b");
  writeFileSync(path.join(folder, "index.json"), JSON.stringify({ photos: { "e1/a.jpg": { type: "image/jpeg", cache: "no-cache" }, "e1/b.jpg": { type: "image/png", cache: "max-age=3600" } } }));
  files = new Map();
  trouble = [];
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const reply = answer(request.method!, new URL(request.url!, "http://x").pathname, request.headers, Buffer.concat(chunks));
      if (!reply) return void request.socket.destroy();
      response.writeHead(reply.status, { "content-type": reply.type }).end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(folder, { recursive: true });
});

describe("the storage part of a backup", () => {
  it("brings every file back with its type and cache time", async () => {
    expect(await run("upload-storage.mjs", folder)).toMatchObject({ code: 0, output: "Uploaded 2 object(s)\n" });
    expect(files.get("e1/a.jpg")).toEqual({ body: "photo a", type: "image/jpeg", cache: "max-age=0" });
    expect(files.get("e1/b.jpg")).toEqual({ body: "photo b", type: "image/png", cache: "max-age=3600" });

    await run("download-storage.mjs", path.join(folder, "again"));
    expect(readFileSync(path.join(folder, "again/photos/e1/b.jpg"), "utf8")).toBe("photo b");
  });

  it("sends a file again when the line drops", async () => {
    trouble = ["dropped", "dropped"];
    expect(await run("upload-storage.mjs", folder)).toMatchObject({ code: 0, output: "Uploaded 2 object(s)\n" });
    expect([...files.keys()].sort()).toEqual(["e1/a.jpg", "e1/b.jpg"]);
  });

  it("fetches a file again when the line drops", async () => {
    await run("upload-storage.mjs", folder);
    trouble = ["dropped", "dropped"];
    expect(await run("download-storage.mjs", path.join(folder, "again"))).toMatchObject({ code: 0 });
    expect(readFileSync(path.join(folder, "again/photos/e1/a.jpg"), "utf8")).toBe("photo a");
  });

  it("stops with the file's name when it is refused every time", async () => {
    trouble = Array(6).fill("refused");
    const { code, output } = await run("upload-storage.mjs", folder);

    expect(code).toBe(1);
    expect(output).toMatch(/photos\/e1\/[ab]\.jpg: mime type is not supported/);
  });
});
