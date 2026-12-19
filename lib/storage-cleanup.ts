import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { R2_QUEUE_BUCKET, removeR2Objects } from "@/lib/media/r2";

/**
 * Deletes the storage objects queued by migration 0038's triggers (DATA-011)
 * and removes their queue rows. Idempotent: removing an already-missing
 * object is not an error, so a crashed run is simply retried.
 */
export async function drainStorageCleanupQueue(batchSize = 500): Promise<{ removed: number }> {
  const client = createServiceRoleClient();
  const { data: rows, error } = await client
    .from("storage_cleanup_queue")
    .select("id, bucket, path")
    .order("id")
    .limit(batchSize);
  if (error) throw error;
  if (!rows?.length) return { removed: 0 };

  const byBucket = new Map<string, { ids: number[]; paths: string[] }>();
  for (const row of rows) {
    const entry = byBucket.get(row.bucket) ?? { ids: [], paths: [] };
    entry.ids.push(row.id);
    entry.paths.push(row.path);
    byBucket.set(row.bucket, entry);
  }

  let removed = 0;
  for (const [bucket, { ids, paths }] of Array.from(byBucket)) {
    if (bucket === R2_QUEUE_BUCKET) {
      await removeR2Objects(paths);
    } else {
      const { error: removeError } = await client.storage.from(bucket).remove(paths);
      if (removeError) throw removeError;
    }
    const { error: dequeueError } = await client.from("storage_cleanup_queue").delete().in("id", ids);
    if (dequeueError) throw dequeueError;
    removed += paths.length;
  }
  return { removed };
}

const LIST_PAGE = 1000;

type Bucket = ReturnType<ReturnType<typeof createServiceRoleClient>["storage"]["from"]>;

/** Everything directly under `prefix`, page by page (a list call returns at most 1000 entries). */
async function listAll(storage: Bucket, prefix: string) {
  const all: NonNullable<Awaited<ReturnType<Bucket["list"]>>["data"]> = [];
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await storage.list(prefix, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw error;
    all.push(...(data ?? []));
    if ((data ?? []).length < LIST_PAGE) return all;
  }
}

/**
 * Removes the files in `<prefix>/<folder>/` that are at least `maxAgeMs` old:
 * uploads that were started and never confirmed (tab closed, file refused).
 * Each list is read to its end before anything is removed, so no page shifts.
 */
export async function sweepStaleUploads(bucket: string, prefix: string, maxAgeMs: number): Promise<number> {
  const storage = createServiceRoleClient().storage.from(bucket);
  const cutoff = Date.now() - maxAgeMs;
  let removed = 0;
  for (const folder of await listAll(storage, prefix)) {
    const stale = (await listAll(storage, `${prefix}/${folder.name}`))
      .filter((f) => f.id !== null && new Date(f.created_at ?? 0).getTime() <= cutoff)
      .map((f) => `${prefix}/${folder.name}/${f.name}`);
    for (let i = 0; i < stale.length; i += LIST_PAGE) {
      const batch = stale.slice(i, i + LIST_PAGE);
      const { error } = await storage.remove(batch);
      if (error) throw error;
      removed += batch.length;
    }
  }
  return removed;
}

/**
 * SEC-005: invitation photos are uploaded to uploads/<event>/<uuid> and moved
 * out on confirm. Uploads never confirmed are removed once they are a day old.
 */
export async function sweepStaleInvitationUploads(maxAgeMs = 24 * 60 * 60 * 1000): Promise<{ removed: number }> {
  return { removed: await sweepStaleUploads("invitation-photos", "uploads", maxAgeMs) };
}
