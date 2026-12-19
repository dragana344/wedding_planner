import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { moveR2Object } from "@/lib/media/r2";

// The copy that puts a checked upload in the album must be tied to the file
// that was checked. The local S3 store ignores that condition, so this checks
// what is sent to R2 and what happens when R2 refuses.

beforeEach(() => {
  vi.stubEnv("R2_MEDIA_ACCESS_KEY_ID", "id");
  vi.stubEnv("R2_MEDIA_SECRET_ACCESS_KEY", "secret");
  vi.stubEnv("R2_MEDIA_ENDPOINT", "https://acc.eu.r2.cloudflarestorage.com");
  vi.stubEnv("R2_MEDIA_BUCKET", "media");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stubR2(copy: () => Response) {
  const requests: Request[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: Request) => {
    requests.push(input);
    return input.method === "PUT" ? copy() : new Response(null, { status: 204 });
  }));
  return requests;
}

const move = () => moveR2Object("albums/pending/e/1", "albums/e/photos/1.jpg", "image/jpeg", '"abc"');

describe("moveR2Object", () => {
  it("copies only the version that was checked, then deletes the upload", async () => {
    const requests = stubR2(() => new Response("<CopyObjectResult/>"));
    await move();
    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      "PUT /media/albums/e/photos/1.jpg",
      "DELETE /media/albums/pending/e/1",
    ]);
    const sent = requests[0].headers;
    expect(sent.get("x-amz-copy-source")).toBe("/media/albums/pending/e/1");
    expect(sent.get("x-amz-copy-source-if-match")).toBe('"abc"');
    expect(sent.get("content-type")).toBe("image/jpeg");
  });

  it("fails, deleting nothing, when R2 says the file changed or the copy broke off", async () => {
    let requests = stubR2(() => new Response("<Error><Code>PreconditionFailed</Code></Error>", { status: 412 }));
    await expect(move()).rejects.toThrow("412 PreconditionFailed");
    expect(requests).toHaveLength(1);
    requests = stubR2(() => new Response("<Error><Code>InternalError</Code></Error>", { status: 200 }));
    await expect(move()).rejects.toThrow("InternalError");
    expect(requests).toHaveLength(1);
  });
});
