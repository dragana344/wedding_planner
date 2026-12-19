// Second copy of the guests' album files (DATA-001). They are too big for the
// nightly archive (one event can be 100 GB), so each file is copied once from
// the media bucket to albums/ in the backup bucket. A file deleted from the
// album keeps its copy for 30 days, in case it was deleted by mistake, and is
// then deleted here too: RETENTION_FACTS promises 35 days at most.
//
//   node scripts/backup/copy-albums.mjs
//
// Needs R2_ENDPOINT, R2_MEDIA_BUCKET with R2_MEDIA_READ_KEY_ID and
// R2_MEDIA_READ_SECRET (a read-only token, so this job cannot harm the
// originals), and R2_BUCKET with AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.
// An EU-jurisdiction bucket answers only at the address with .eu, any other
// bucket only at the one without. The backups are in the first kind and the
// albums in the second; R2_MEDIA_ENDPOINT overrides that for the albums.
import { AwsClient } from "aws4fetch";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const KEEP_DAYS = 30;
const PARALLEL = 4;
/** Not in albums/: listing the copies must not return it. */
const MISSING_KEY = "albums-missing.json";

const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const region = process.env.AWS_DEFAULT_REGION || "auto";
const endpoint = need("R2_ENDPOINT").replace(/\/+$/, "");
const mediaEndpoint = (process.env.R2_MEDIA_ENDPOINT || endpoint.replace(".eu.r2.", ".r2.")).replace(/\/+$/, "");
const store = (address, bucket, accessKeyId, secretAccessKey) => ({
  base: `${address}/${bucket}`,
  client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region, retries: 3 }),
});
const media = store(mediaEndpoint, need("R2_MEDIA_BUCKET"), need("R2_MEDIA_READ_KEY_ID"), need("R2_MEDIA_READ_SECRET"));
const backup = store(endpoint, need("R2_BUCKET"), need("AWS_ACCESS_KEY_ID"), need("AWS_SECRET_ACCESS_KEY"));
const prefix = process.env.BACKUP_ALBUM_PREFIX || "albums/"; // where the copies go; tests use another

const objectUrl = (s, key) => `${s.base}/${key.split("/").map(encodeURIComponent).join("/")}`;
async function ok(response, what) {
  if (!response.ok) throw new Error(`${what}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return response;
}
const unescapeXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** key → size of every file under `under`. */
async function list(s, under) {
  const files = new Map();
  let next = null;
  do {
    const url = new URL(s.base);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", under);
    if (next) url.searchParams.set("continuation-token", next);
    const xml = await (await ok(await s.client.fetch(url), `list ${under}`)).text();
    for (const [, entry] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      files.set(unescapeXml(/<Key>([^<]*)<\/Key>/.exec(entry)[1]), Number(/<Size>(\d+)<\/Size>/.exec(entry)[1]));
    }
    next = /<IsTruncated>true</.test(xml) ? unescapeXml(/<NextContinuationToken>([^<]*)</.exec(xml)[1]) : null;
  } while (next);
  return files;
}

async function eachParallel(items, run) {
  const queue = [...items];
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length) await run(queue.shift()); }));
}

const originals = new Map([...(await list(media, "albums/"))].filter(([key]) => !key.startsWith("albums/pending/")));
const copies = new Map([...(await list(backup, prefix))].map(([key, size]) => ["albums/" + key.slice(prefix.length), size]));
const copyKey = (key) => prefix + key.slice("albums/".length);

const work = await mkdtemp(path.join(tmpdir(), "albums-"));
let copied = 0;
let bytes = 0;
let gone = 0;
try {
  await eachParallel([...originals].filter(([key, size]) => copies.get(key) !== size), async ([key, size]) => {
    const source = await media.client.fetch(objectUrl(media, key));
    if (source.status === 404) { gone++; return; } // deleted since the list was read
    await ok(source, `read ${key}`);
    const file = path.join(work, key.replaceAll("/", "_"));
    await pipeline(Readable.fromWeb(source.body), createWriteStream(file));
    const blob = await openAsBlob(file);
    if (blob.size !== size) throw new Error(`${key}: ${blob.size} bytes read, ${size} expected`);
    const target = objectUrl(backup, copyKey(key));
    const headers = { "content-type": source.headers.get("content-type") ?? "application/octet-stream" };
    const signed = await backup.client.sign(target, { method: "PUT", headers });
    await ok(await fetch(target, { method: "PUT", headers: signed.headers, body: blob }), `write ${key}`);
    await rm(file);
    copied++;
    bytes += size;
  });
} finally {
  await rm(work, { recursive: true, force: true });
}

// Files whose original is gone: since when, so each copy is kept KEEP_DAYS.
const missingUrl = objectUrl(backup, (prefix === "albums/" ? "" : prefix) + MISSING_KEY);
const stored = await backup.client.fetch(missingUrl);
const before = stored.status === 404 ? {} : await (await ok(stored, "read the list of missing files")).json();
const now = Date.now();
const missing = {};
const expired = [];
for (const key of copies.keys()) {
  if (originals.has(key)) continue;
  const since = before[key] ?? new Date(now).toISOString();
  if (now - Date.parse(since) >= KEEP_DAYS * 86_400_000) expired.push(key);
  else missing[key] = since;
}
// An empty album bucket next to a full backup is a mistake (wrong bucket,
// wrong token), not thousands of deletions.
if (originals.size === 0 && expired.length > 0) throw new Error(`The media bucket lists no files but the backup has ${copies.size}: nothing deleted, check R2_MEDIA_BUCKET.`);
await eachParallel(expired, async (key) => {
  const response = await backup.client.fetch(objectUrl(backup, copyKey(key)), { method: "DELETE" });
  if (response.status !== 404) await ok(response, `delete ${key}`);
});
await ok(await backup.client.fetch(missingUrl, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(missing) }), "save the list of missing files");

console.log(`Albums: ${originals.size} file(s), ${copied} copied (${Math.round(bytes / 1024 / 1024)} MB), ${gone} deleted meanwhile; copies of ${Object.keys(missing).length} deleted file(s) kept, ${expired.length} removed after ${KEEP_DAYS} days.`);
