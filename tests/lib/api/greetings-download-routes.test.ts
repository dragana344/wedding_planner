// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

// C1/C2: the greeting video downloads — auth, 404, headers and the ZIP's
// parts. The data layer is mocked; couple-authz.test.ts covers isolation.

vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { event_date: "2027-06-12" } }) }) }) }),
  }),
}));
const bytes = (text: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });
vi.mock("@/lib/media/storage", () => ({ openObjectStream: vi.fn(async () => bytes("VIDEO")) }));
vi.mock("@/lib/media/greetings", () => ({
  getGreetingVideo: vi.fn(async (_event: string, id: string) =>
    id === "00000000-0000-4000-8000-000000000001" ? { path: "e1/videos/x.mp4", firstName: "Ана", lastName: "Петрова", extension: "mp4" } : null,
  ),
  videoContentType: () => "video/mp4",
}));
const file = (name: string) => ({ name, bytes: 5, kind: "greeting" as const, open: async () => bytes("zzzzz") });
vi.mock("@/lib/couple/keepsake/media", () => ({ listGreetingVideoFiles: vi.fn(async () => [file("Ана Петрова.mp4"), file("Борис.mp4")]) }));

const { GET: single } = await import("@/app/api/couple/greetings/[id]/download/route");
const { GET: zip } = await import("@/app/api/couple/greetings/zip/route");

const request = (path: string, headers: Record<string, string> = { "x-couple-event-id": "e1" }) => new NextRequest(`http://localhost${path}`, { headers });
const ID = "00000000-0000-4000-8000-000000000001";

describe("greeting video downloads", () => {
  it("refuse a request without a couple session", async () => {
    expect((await single(request(`/api/couple/greetings/${ID}/download`, {}), { params: { id: ID } })).status).toBe(401);
    expect((await zip(request("/api/couple/greetings/zip?part=1", {}), { params: {} })).status).toBe(401);
  });

  it("streams one video as an attachment named after the guest", async () => {
    const res = await single(request(`/api/couple/greetings/${ID}/download`), { params: { id: ID } });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    const disposition = res.headers.get("content-disposition")!;
    expect(disposition).toMatch(/^attachment;/);
    expect(decodeURIComponent(disposition)).toContain("Ана Петрова.mp4");
    expect(await res.text()).toBe("VIDEO");
  });

  it("answers 404 for a greeting without a video or from another event", async () => {
    const other = "00000000-0000-4000-8000-000000000002";
    expect((await single(request(`/api/couple/greetings/${other}/download`), { params: { id: other } })).status).toBe(404);
  });

  it("zips only the video greetings, by guest name", async () => {
    const res = await zip(request("/api/couple/greetings/zip?part=1"), { params: {} });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(decodeURIComponent(res.headers.get("content-disposition")!)).toContain("Видео честитки 2027-06-12.zip");
    const text = Buffer.from(await res.arrayBuffer()).toString("utf8");
    expect(text.startsWith("PK")).toBe(true);
    expect(text).toContain("Ана Петрова.mp4");
    expect(text).toContain("Борис.mp4");
  });

  it("rejects a part that does not exist and a malformed pin", async () => {
    expect((await zip(request("/api/couple/greetings/zip?part=2"), { params: {} })).status).toBe(400);
    expect((await zip(request("/api/couple/greetings/zip?part=1&before=nope"), { params: {} })).status).toBe(400);
  });
});
