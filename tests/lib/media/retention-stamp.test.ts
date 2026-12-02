import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stampRetentionNotice } from "@/lib/media/retention";

// The couple is warned first, then the album is stamped. A stamp write that
// fails once (a transient error) is tried again, so the next run does not
// send the same warning a second time.

function fakeClient(failures: number) {
  const writes: { table: string; values: unknown; eventId: unknown }[] = [];
  let left = failures;
  const client = {
    from: (table: string) => ({
      update: (values: unknown) => ({
        eq: async (_col: string, eventId: unknown) => {
          writes.push({ table, values, eventId });
          if (left > 0) {
            left -= 1;
            return { error: { message: "transient" } };
          }
          return { error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { client, writes };
}

describe("stampRetentionNotice", () => {
  const now = new Date("2027-03-01T10:00:00Z");

  it("stamps once when the write works", async () => {
    const { client, writes } = fakeClient(0);
    await stampRetentionNotice(client, "ev-1", now, () => Promise.resolve());
    expect(writes).toEqual([{ table: "event_albums", values: { retention_notice_sent_at: now.toISOString() }, eventId: "ev-1" }]);
  });

  it("tries a failed write again", async () => {
    const { client, writes } = fakeClient(2);
    await stampRetentionNotice(client, "ev-2", now, () => Promise.resolve());
    expect(writes).toHaveLength(3);
  });

  it("gives up after three failed writes, with the error", async () => {
    const { client, writes } = fakeClient(5);
    const wait = vi.fn(() => Promise.resolve());
    await expect(stampRetentionNotice(client, "ev-3", now, wait)).rejects.toMatchObject({ message: "transient" });
    expect(writes).toHaveLength(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });
});
