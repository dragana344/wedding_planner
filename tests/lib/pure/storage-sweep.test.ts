import { describe, it, expect, vi, beforeEach } from "vitest";

// T1.4: the sweep reads every page of the folder and file lists (a list call
// returns at most 1000 entries), and removes only old files.
const OLD = "2020-01-01T00:00:00Z";
const state = vi.hoisted(() => ({ tree: new Map<string, { name: string; id: string | null; created_at: string | null }[]>(), removed: [] as string[][] }));
vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: () => ({
    storage: {
      from: () => ({
        list: async (prefix: string, { limit, offset }: { limit: number; offset: number }) => ({
          data: (state.tree.get(prefix) ?? []).slice(offset, offset + Math.min(limit, 1000)),
          error: null,
        }),
        remove: async (paths: string[]) => {
          state.removed.push(paths);
          return { data: null, error: null };
        },
      }),
    },
  }),
}));
import { sweepStaleUploads } from "@/lib/storage-cleanup";

beforeEach(() => {
  state.tree.clear();
  state.removed.length = 0;
});

describe("sweepStaleUploads", () => {
  it("reaches the folders and files past the first 1000", async () => {
    const folders = Array.from({ length: 1002 }, (_, i) => `f${i}`);
    state.tree.set("pending", folders.map((name) => ({ name, id: null, created_at: null })));
    state.tree.set("pending/f1001", Array.from({ length: 1500 }, (_, i) => ({ name: `x${i}`, id: "1", created_at: OLD })));
    expect(await sweepStaleUploads("event-media", "pending", 1000)).toBe(1500);
    expect(state.removed.map((b) => b.length)).toEqual([1000, 500]);
  });

  it("leaves new uploads and nested folders alone", async () => {
    state.tree.set("pending", [{ name: "f", id: null, created_at: null }]);
    state.tree.set("pending/f", [
      { name: "old", id: "1", created_at: OLD },
      { name: "new", id: "2", created_at: new Date().toISOString() },
      { name: "folder", id: null, created_at: null },
    ]);
    expect(await sweepStaleUploads("event-media", "pending", 60_000)).toBe(1);
    expect(state.removed).toEqual([["pending/f/old"]]);
  });
});
