// Restores storage objects from a backup directory produced by
// download-storage.mjs into a Supabase project (DATA-002 restore drill).
//
//   node scripts/backup/upload-storage.mjs <backup-dir>/storage
//
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY of the TARGET project.
import { createClient } from "@supabase/supabase-js";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { threeTries } from "./three-tries.mjs";

const dir = process.argv[2];
const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!dir || !url || !key) {
  console.error("Usage: node scripts/backup/upload-storage.mjs <dir> (with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY of the target)");
  process.exit(1);
}
const admin = createClient(url, key, { auth: { persistSession: false } });

async function* files(root) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else yield full;
  }
}

const index = JSON.parse(await readFile(path.join(dir, "index.json"), "utf8"));
let total = 0;
for (const bucket of Object.keys(index)) {
  if (Object.keys(index[bucket]).length === 0) continue;
  const bucketDir = path.join(dir, bucket);
  for await (const file of files(bucketDir)) {
    const objectPath = path.relative(bucketDir, file).split(path.sep).join("/");
    const { type, cache } = index[bucket][objectPath] ?? {};
    const body = await readFile(file);
    await threeTries(`${bucket}/${objectPath}`, () =>
      admin.storage.from(bucket).upload(objectPath, body, {
        upsert: true,
        contentType: type,
        // Stored as "max-age=3600"; the upload takes the number of seconds. The
        // guests' photos are "no-cache": 0 keeps them out of the cache too.
        cacheControl: /max-age=(\d+)/.exec(cache ?? "")?.[1] ?? "0",
      }),
    );
    total += 1;
  }
}
console.log(`Uploaded ${total} object(s)`);
