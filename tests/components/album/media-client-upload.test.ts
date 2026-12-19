import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ supabaseUrl: () => "http://storage.test", supabaseAnonKey: () => "anon" }));

import {
  RequestError,
  UPLOAD_CONNECTION_LOST,
  UPLOAD_EXPIRED,
  UPLOAD_FAILED,
  UPLOAD_REFUSED_TOO_BIG,
  postJson,
  signedUpload,
  uploadErrorMessage,
} from "@/components/album/media-client";

const blob = new Blob(["x"], { type: "video/mp4" });

/** First fetch = our API's signed URL, second = the PUT to storage. */
function stubFetch(put: () => Promise<Response>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string) =>
      url.startsWith("/api/")
        ? Promise.resolve(new Response(JSON.stringify({ path: "p", token: "t", bucket: "b" }), { status: 200 }))
        : put(),
    ),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe("signedUpload error messages", () => {
  it("says the file is too big when storage answers 413", async () => {
    stubFetch(() => Promise.resolve(new Response("{}", { status: 413 })));
    await expect(signedUpload("/api/x", blob)).rejects.toThrow(UPLOAD_REFUSED_TOO_BIG);
  });

  it("says the connection dropped when the request gets no answer", async () => {
    stubFetch(() => Promise.reject(new TypeError("Failed to fetch")));
    await expect(signedUpload("/api/x", blob)).rejects.toThrow(UPLOAD_CONNECTION_LOST);
  });

  it("says the link expired on 401/403", async () => {
    stubFetch(() => Promise.resolve(new Response("{}", { status: 403 })));
    await expect(signedUpload("/api/x", blob)).rejects.toThrow(UPLOAD_EXPIRED);
  });

  it("keeps the generic message for anything else", async () => {
    stubFetch(() => Promise.resolve(new Response("{}", { status: 500 })));
    await expect(signedUpload("/api/x", blob)).rejects.toThrow(UPLOAD_FAILED);
  });
});

describe("where the file goes", () => {
  const calls = () => vi.mocked(fetch).mock.calls as unknown as [string, RequestInit][];

  it("sends it straight to the link the API gave (R2), with no Supabase key", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.startsWith("/api/") ? Response.json({ path: "albums/pending/e/1", url: "https://r2.test/put?sig=1" }) : new Response(null, { status: 200 }))));
    await expect(signedUpload("/api/x", blob)).resolves.toBe("albums/pending/e/1");
    expect(calls()[1][0]).toBe("https://r2.test/put?sig=1");
    // The bucket's CORS rule allows this one header only.
    expect(calls()[1][1].headers).toEqual({ "content-type": "video/mp4" });
  });

  it("sends it to Supabase Storage when the API gave a token", async () => {
    stubFetch(() => Promise.resolve(new Response("{}", { status: 200 })));
    await expect(signedUpload("/api/x", blob)).resolves.toBe("p");
    expect(calls()[1][0]).toBe("http://storage.test/storage/v1/object/upload/sign/b/p?token=t");
  });
});

describe("refusals from our API carry their status (a 429 is a limit, shown as a calm notice)", () => {
  it("postJson throws the server's message with the HTTP status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Прикачивте многу видеа — обидете се повторно за неколку минути." }, { status: 429 })));
    const err = await postJson("/api/x", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RequestError);
    expect(err).toMatchObject({ status: 429, message: "Прикачивте многу видеа — обидете се повторно за неколку минути." });
  });

  it("falls back to the caller's message when the answer has none", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })));
    await expect(postJson("/api/x", {}, "Не успеа.")).rejects.toMatchObject({ status: 502, message: "Не успеа." });
  });
});

describe("uploadErrorMessage: what the guest reads next to a failed file", () => {
  it("uses the server's words, a known upload message, or the generic one — never a browser's raw error", () => {
    expect(uploadErrorMessage(new RequestError("Просторот за овој албум е полн.", 400))).toBe("Просторот за овој албум е полн.");
    expect(uploadErrorMessage(new Error(UPLOAD_EXPIRED))).toBe(UPLOAD_EXPIRED);
    expect(uploadErrorMessage(new TypeError("Failed to fetch"))).toBe(UPLOAD_CONNECTION_LOST);
    expect(uploadErrorMessage(new RangeError("Invalid array length"))).toBe(UPLOAD_FAILED);
    expect(uploadErrorMessage("nope")).toBe(UPLOAD_FAILED);
  });
});
