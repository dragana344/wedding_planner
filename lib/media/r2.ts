import "server-only";
import { AwsClient } from "aws4fetch";

// The guests' album files in Cloudflare R2 (S3 API): one event's album can be
// 100 GB, which is what Supabase Storage includes for the whole project. Only
// files whose path starts with ALBUM_PREFIX live here, so a path alone says
// where its file is and albums from before the switch keep being read from
// Supabase (lib/media/storage.ts picks). Without the R2_MEDIA_* variables
// (local development, tests) new uploads go to Supabase as before.

export const ALBUM_PREFIX = "albums/";
/** What storage_cleanup_queue calls this store (0242). */
export const R2_QUEUE_BUCKET = "r2-media";

export function isR2Path(path: string): boolean {
  return path.startsWith(ALBUM_PREFIX);
}

type Store = { client: AwsClient; bucket: string; base: string; origin: string };

function store(): Store | null {
  const accessKeyId = process.env.R2_MEDIA_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_MEDIA_SECRET_ACCESS_KEY;
  const endpoint = process.env.R2_MEDIA_ENDPOINT?.replace(/\/+$/, "");
  const bucket = process.env.R2_MEDIA_BUCKET;
  if (!accessKeyId || !secretAccessKey || !endpoint || !bucket) return null;
  // R2's region is always "auto"; only the local test store has another.
  const region = process.env.R2_MEDIA_REGION || "auto";
  return {
    client: new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region, retries: 2 }),
    bucket,
    base: `${endpoint}/${bucket}`,
    origin: new URL(endpoint).origin,
  };
}

function requireStore(): Store {
  const s = store();
  if (!s) throw new Error("R2 media storage is not configured (R2_MEDIA_*). See docs/production/SECRETS.md.");
  return s;
}

/**
 * Whether new album uploads go to R2. The page's Content-Security-Policy is
 * fixed when the app is built, so a build that did not see the address
 * (R2_MEDIA_ORIGIN, next.config.mjs) would block every upload: that build
 * keeps using Supabase.
 */
export function albumUploadsGoToR2(): boolean {
  const s = store();
  return s !== null && process.env.R2_MEDIA_ORIGIN === s.origin;
}

const objectUrl = (s: Store, key: string) => `${s.base}/${key.split("/").map(encodeURIComponent).join("/")}`;

async function presign(key: string, method: "GET" | "PUT", seconds: number, headers: Record<string, string> = {}): Promise<string> {
  const s = requireStore();
  const url = new URL(objectUrl(s, key));
  url.searchParams.set("X-Amz-Expires", String(seconds));
  return (await s.client.sign(url, { method, headers, aws: { signQuery: true, allHeaders: true } })).url;
}

/**
 * A link the browser PUTs the file to. The size is part of the signature, so
 * the store refuses a body of any other size: R2 has no size limit per bucket
 * that would otherwise bound what a leaked album link can store (0081).
 */
export function presignUpload(key: string, bytes: number, seconds = 60 * 60): Promise<string> {
  return presign(key, "PUT", seconds, { "content-length": String(bytes) });
}

export function presignDownload(key: string, seconds: number): Promise<string> {
  return presign(key, "GET", seconds);
}

async function expectOk(response: Response, what: string): Promise<void> {
  if (response.ok) return;
  const body = await response.text().catch(() => "");
  const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? "";
  throw new Error(`R2 ${what} failed: ${response.status} ${code}`.trim());
}

/**
 * Copies a checked upload to its final name with the type its bytes showed,
 * then drops the upload. S3 has no move: after a failed delete the upload is
 * left for the daily sweep. The upload link still works at this point, so the
 * copy is refused unless the file is the one that was checked (`etag`).
 */
export async function moveR2Object(from: string, to: string, mime: string, etag: string): Promise<void> {
  const s = requireStore();
  const source = `/${s.bucket}/${from.split("/").map(encodeURIComponent).join("/")}`;
  const copied = await s.client.fetch(objectUrl(s, to), {
    method: "PUT",
    headers: { "x-amz-copy-source": source, "x-amz-copy-source-if-match": etag, "x-amz-metadata-directive": "REPLACE", "content-type": mime, "cache-control": "private, max-age=3600" },
  });
  // A copy can fail after the 200 was sent; the answer then holds an <Error>.
  const body = await copied.text();
  if (!copied.ok || body.includes("<Error>")) {
    throw new Error(`R2 copy failed: ${copied.status} ${/<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? ""}`.trim());
  }
  await removeR2Objects([from]).catch(() => {});
}

const DELETE_PARALLEL = 10;

/** Deletes the files; one that is already gone is not an error. */
export async function removeR2Objects(keys: string[]): Promise<void> {
  const s = requireStore();
  for (let i = 0; i < keys.length; i += DELETE_PARALLEL) {
    await Promise.all(
      keys.slice(i, i + DELETE_PARALLEL).map(async (key) => {
        const response = await s.client.fetch(objectUrl(s, key), { method: "DELETE" });
        if (response.status !== 404) await expectOk(response, "delete");
      }),
    );
  }
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Every file under `prefix`, with when it was stored. */
export async function listR2Objects(prefix: string): Promise<{ key: string; storedAt: Date }[]> {
  const s = requireStore();
  const files: { key: string; storedAt: Date }[] = [];
  let next: string | null = null;
  do {
    const url = new URL(s.base);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", prefix);
    if (next) url.searchParams.set("continuation-token", next);
    const response = await s.client.fetch(url);
    await expectOk(response, "list");
    const xml = await response.text();
    for (const [, entry] of Array.from(xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g))) {
      const key = /<Key>([^<]*)<\/Key>/.exec(entry)?.[1];
      const stored = /<LastModified>([^<]*)<\/LastModified>/.exec(entry)?.[1];
      if (key && stored) files.push({ key: unescapeXml(key), storedAt: new Date(stored) });
    }
    const token: string | undefined = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1];
    next = /<IsTruncated>true<\/IsTruncated>/.test(xml) && token ? unescapeXml(token) : null;
  } while (next);
  return files;
}

/** Uploads never confirmed, at least `maxAgeMs` old (the daily storage cron). */
export async function sweepStaleR2Uploads(maxAgeMs: number): Promise<number> {
  if (!store()) return 0;
  const cutoff = Date.now() - maxAgeMs;
  const stale = (await listR2Objects(`${ALBUM_PREFIX}pending/`)).filter((f) => f.storedAt.getTime() <= cutoff).map((f) => f.key);
  await removeR2Objects(stale);
  return stale.length;
}
