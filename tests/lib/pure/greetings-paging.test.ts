// @vitest-environment node
//
// An event with more greetings than the API returns in one answer (1000 rows),
// and more videos than Storage signs in one request (1000 paths).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { memoryDb, type Row } from "@/tests/helpers/memory-db";

const holder = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => holder.client }));

import { listGreetings } from "@/lib/media/greetings";
import { listGreetingVideoFiles } from "@/lib/couple/keepsake/media";

const GREETINGS = 2304;
/** g0000 is the oldest; three at a time share the same second. */
const greeting = (i: number): Row => ({
  id: `g${String(i).padStart(4, "0")}`, event_id: "e1", guest_id: null, first_name: "Гостин", last_name: String(i), message: "Среќно!",
  video_path: `e1/greetings/${i}.mp4`, video_bytes: 1000 + i, hidden_at: null,
  created_at: new Date(Date.UTC(2027, 5, 12, 18, 0, Math.floor(i / 3))).toISOString(),
});

let greetings: Row[];

beforeEach(() => {
  greetings = Array.from({ length: GREETINGS }, (_, i) => greeting(i));
  const { client } = memoryDb({ event_greetings: greetings });
  const storage = {
    from: () => ({
      createSignedUrls: async (paths: string[]) =>
        paths.length > 1000
          ? { data: null, error: { message: "body/paths must NOT have more than 1000 items" } }
          : { data: paths.map((path) => ({ path, signedUrl: `https://files.example/${path}`, error: null })), error: null },
    }),
  };
  holder.client = { ...client, storage };
});

describe("more than 1000 greetings", () => {
  it("shows the couple every one, newest first, each with its video", async () => {
    const list = await listGreetings("e1");
    expect(list.map((g) => g.id)).toEqual(greetings.map((g) => g.id).reverse());
    expect(list.filter((g) => g.videoUrl === null)).toEqual([]);
    expect(list[0].videoUrl).toBe("https://files.example/e1/greetings/2303.mp4");
  });

  it("leaves out the hidden ones wherever they are in the list, unless asked for", async () => {
    greetings[5].hidden_at = "2027-06-13T08:00:00.000Z";
    greetings[2000].hidden_at = "2027-06-13T08:00:00.000Z";
    const visible = await listGreetings("e1");
    expect(visible).toHaveLength(GREETINGS - 2);
    expect(visible.some((g) => g.hidden)).toBe(false);
    expect((await listGreetings("e1", { includeHidden: true })).filter((g) => g.hidden).map((g) => g.id)).toEqual(["g2000", "g0005"]);
  });

  it("packs every video into the couple's download, oldest first", async () => {
    const files = await listGreetingVideoFiles("e1");
    expect(files.map((f) => f.bytes)).toEqual(greetings.map((g) => g.video_bytes));
  });
});
