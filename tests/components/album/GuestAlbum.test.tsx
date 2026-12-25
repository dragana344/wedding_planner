import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestAlbum } from "@/components/album/GuestAlbum";

// C1 / 0151: the guests' QR page, for the shared album only. Photos are
// compressed in the browser, videos go as they are; both are sent straight to
// Storage with a signed upload, then confirmed. Greetings moved to the
// invitation (tests/components/invite/InvitationGreeting.test.tsx).
// Group D: a file that fails never stops the batch, the failed ones can be
// retried, and the guest sees and deletes their own uploads from this device.

const media = vi.hoisted(() => ({
  compressImage: vi.fn(async (file: File) => ({ blob: new Blob([file.name], { type: "image/jpeg" }), width: 100, height: 80 })),
  videoDuration: vi.fn(async () => 12),
}));
vi.mock("@/components/album/media-client", async (original) => ({
  ...(await original<typeof import("@/components/album/media-client")>()),
  compressImage: media.compressImage,
  videoDuration: media.videoDuration,
}));

const TOKEN = "t".repeat(24);
const storagePuts = (fetchMock: ReturnType<typeof okFetch>) =>
  fetchMock.mock.calls.filter(([url, init]) => String(url).includes("/storage/v1/object/upload/sign/") && init?.method === "PUT");
const PICK = "Изберете фотографии и видеа";
const photos = (n: number) => Array.from({ length: n }, (_, i) => new File([`photo-${i}`], `IMG_${i}.jpg`, { type: "image/jpeg" }));

type Mine = { id: string; kind: "photo" | "video"; url: string; createdAt: string };

function okFetch(overrides: Record<string, () => Response> = {}, mine: Mine[] = []) {
  return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
    for (const [suffix, make] of Object.entries(overrides)) if (url.endsWith(suffix)) return make();
    if (url.endsWith("/mine")) return Response.json({ items: mine, hasMore: false });
    if (url.includes("/mine/") && init?.method === "DELETE") return Response.json({ ok: true });
    if (url.includes("/storage/v1/object/upload/sign/")) return Response.json({ Key: "x" });
    if (url.endsWith("/photos")) return Response.json({ path: `pending/e/${crypto.randomUUID()}`, token: "tok", bucket: "event-media-uploads" });
    if (url.endsWith("/videos")) return Response.json({ path: `pending/e/${crypto.randomUUID()}`, token: "tok", bucket: "event-media" });
    if (url.endsWith("/photos/confirm") || url.endsWith("/videos/confirm")) return Response.json({ id: crypto.randomUUID() });
    throw new Error(`unexpected ${url}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  try {
    localStorage.clear();
  } catch {
    // storage may be unavailable
  }
});

describe("photo upload", () => {
  it("cannot pick photos until the guest consents", async () => {
    global.fetch = okFetch() as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    const input = screen.getByLabelText(PICK);
    expect(input).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/Се согласувам фотографиите и видеата да бидат прикажани во албумот/));
    expect(input).toBeEnabled();
  });

  it("uploads every chosen photo and shows progress", async () => {
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.type(screen.getByLabelText("Вашето име (не е задолжително)"), "Тетка Роса");
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(3));

    await waitFor(() => expect(screen.getByText("3 прикачени")).toBeInTheDocument());
    const puts = storagePuts(fetchMock);
    expect(puts).toHaveLength(3);
    expect(puts[0][0]).toMatch(/\/storage\/v1\/object\/upload\/sign\/event-media-uploads\/pending\/e\/[0-9a-f-]+\?token=tok$/);
    expect(new Headers(puts[0][1]!.headers).get("content-type")).toBe("image/jpeg");
    const confirms = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/photos/confirm"));
    expect(confirms).toHaveLength(3);
    expect(JSON.parse(String((confirms[0][1] as RequestInit).body))).toMatchObject({ consent: true, uploader_name: "Тетка Роса", width: 100, height: 80 });
    // The page asks for the guest's own uploads first: that visit is what sets the device cookie.
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/e/${TOKEN}/mine`);
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/e/${TOKEN}/photos`);
    expect(screen.queryByRole("button", { name: "Обиди се повторно" })).not.toBeInTheDocument();
  });

  it("lists every photo with the server's message when the album is full, without uploading", async () => {
    const fetchMock = okFetch({
      "/photos": () => Response.json({ error: "Просторот за овој албум е полн. Парот може да активира поголем пакет." }, { status: 400 }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(2));
    expect(await screen.findByText("0 прикачени, 2 не успеаја")).toBeInTheDocument();
    const failed = within(screen.getByRole("list", { name: "Не успеаја" })).getAllByRole("listitem");
    expect(failed.map((li) => li.textContent)).toEqual([
      "IMG_0.jpgПросторот за овој албум е полн. Парот може да активира поголем пакет.",
      "IMG_1.jpgПросторот за овој албум е полн. Парот може да активира поголем пакет.",
    ]);
    expect(storagePuts(fetchMock)).toHaveLength(0);
  });

  it("lists a photo the browser cannot read as not uploadable and carries on with the rest", async () => {
    const { PhotoProcessError } = await import("@/components/album/media-client");
    media.compressImage.mockRejectedValueOnce(new PhotoProcessError());
    global.fetch = okFetch() as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(2));
    await waitFor(() => expect(screen.getByText("1 прикачени")).toBeInTheDocument());
    const skipped = within(screen.getByRole("list", { name: "Не може да се прикачат" })).getAllByRole("listitem");
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toHaveTextContent("Оваа фотографија не може да се обработи");
    // Nothing to retry: trying again can't make the browser read it.
    expect(screen.queryByRole("button", { name: "Обиди се повторно" })).not.toBeInTheDocument();
  });
});

describe("a failed file never stops the batch (decision 1b)", () => {
  /** Fails the storage PUT of the photos whose turn (0-based) is in `turns`. */
  function failingPuts(turns: number[], mode: "offline" | "500" = "500") {
    let put = 0;
    const base = okFetch();
    return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      if (url.includes("/storage/v1/object/upload/sign/") && turns.includes(put++)) {
        if (mode === "offline") throw new TypeError("Failed to fetch");
        return new Response("{}", { status: 500 });
      }
      return base(url, init);
    });
  }

  it("uploads the rest, shows the count and names the failed files with the reason", async () => {
    const fetchMock = failingPuts([1, 3], "offline");
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(6));

    expect(await screen.findByText("4 прикачени, 2 не успеаја")).toBeInTheDocument();
    const failed = within(screen.getByRole("list", { name: "Не успеаја" })).getAllByRole("listitem");
    expect(failed).toHaveLength(2);
    for (const li of failed) expect(li).toHaveTextContent("Врската се прекина додека се прикачуваше.");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/photos/confirm"))).toHaveLength(4);
    // Not styled or announced as an error.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("\"Обиди се повторно\" sends only the failed files again", async () => {
    const fetchMock = failingPuts([0, 2]);
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    // One at a time would be simpler to follow, but the order of three parallel uploads is all the test needs.
    await userEvent.upload(screen.getByLabelText(PICK), photos(5));
    expect(await screen.findByText("3 прикачени, 2 не успеаја")).toBeInTheDocument();
    const failedNames = within(screen.getByRole("list", { name: "Не успеаја" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent!.replace("Не успеа прикачувањето. Обидете се повторно.", ""));
    expect(failedNames).toHaveLength(2);

    media.compressImage.mockClear();
    const startsBefore = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/photos")).length;
    await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));

    expect(await screen.findByText("5 прикачени")).toBeInTheDocument();
    expect(media.compressImage.mock.calls.map(([file]) => file.name).sort()).toEqual([...failedNames].sort());
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/photos")).length - startsBefore).toBe(2);
    expect(screen.queryByRole("list", { name: "Не успеаја" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Обиди се повторно" })).not.toBeInTheDocument();
  });

  describe("when only the confirmation failed (the file itself arrived)", () => {
    const calls = (fetchMock: ReturnType<typeof okFetch>, suffix: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
    const confirmedPaths = (fetchMock: ReturnType<typeof okFetch>) =>
      calls(fetchMock, "/photos/confirm").map(([, init]) => JSON.parse(String(init!.body)).path as string);

    it("retry confirms the same upload again: no second upload, no second start counted", async () => {
      let lost = true;
      const base = okFetch();
      const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
        // The first confirm's answer never arrives (the phone lost its connection).
        if (url.endsWith("/photos/confirm") && lost) {
          lost = false;
          throw new TypeError("Failed to fetch");
        }
        return base(url, init);
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      render(<GuestAlbum token={TOKEN} />);
      await userEvent.type(screen.getByLabelText("Вашето име (не е задолжително)"), "Роса");
      await userEvent.click(screen.getByLabelText(/Се согласувам/));
      await userEvent.upload(screen.getByLabelText(PICK), photos(1));
      expect(await screen.findByText("0 прикачени, 1 не успеа")).toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Не успеаја" })).toHaveTextContent("Врската се прекина");
      expect(calls(fetchMock, "/photos")).toHaveLength(1);
      expect(storagePuts(fetchMock)).toHaveLength(1);

      media.compressImage.mockClear();
      await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));

      expect(await screen.findByText("1 прикачени")).toBeInTheDocument();
      expect(calls(fetchMock, "/photos")).toHaveLength(1);
      expect(storagePuts(fetchMock)).toHaveLength(1);
      expect(media.compressImage).not.toHaveBeenCalled();
      const [first, second] = calls(fetchMock, "/photos/confirm").map(([, init]) => JSON.parse(String(init!.body)));
      expect(second).toEqual(first);
      expect(second).toMatchObject({ consent: true, uploader_name: "Роса", width: 100, height: 80 });
      expect(screen.queryByRole("button", { name: "Обиди се повторно" })).not.toBeInTheDocument();
    });

    it("keeps confirming the same upload while there is still no answer", async () => {
      let lost = 2;
      const base = okFetch();
      const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
        if (url.endsWith("/photos/confirm") && lost-- > 0) throw new TypeError("Failed to fetch");
        return base(url, init);
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      render(<GuestAlbum token={TOKEN} />);
      await userEvent.click(screen.getByLabelText(/Се согласувам/));
      await userEvent.upload(screen.getByLabelText(PICK), photos(1));
      expect(await screen.findByText("0 прикачени, 1 не успеа")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
      await waitFor(() => expect(calls(fetchMock, "/photos/confirm")).toHaveLength(2));
      expect(await screen.findByText("0 прикачени, 1 не успеа")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
      expect(await screen.findByText("1 прикачени")).toBeInTheDocument();
      expect(new Set(confirmedPaths(fetchMock)).size).toBe(1);
      expect(calls(fetchMock, "/photos")).toHaveLength(1);
    });

    it("sends the file again from the start when the server no longer has that upload", async () => {
      let turn = 0;
      const base = okFetch();
      const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
        if (url.endsWith("/photos/confirm")) {
          turn += 1;
          if (turn === 1) return new Response("{}", { status: 502 });
          if (turn === 2) return Response.json({ error: "Неважечко прикачување." }, { status: 400 });
        }
        return base(url, init);
      });
      global.fetch = fetchMock as unknown as typeof fetch;
      render(<GuestAlbum token={TOKEN} />);
      await userEvent.click(screen.getByLabelText(/Се согласувам/));
      await userEvent.upload(screen.getByLabelText(PICK), photos(1));
      expect(await screen.findByText("0 прикачени, 1 не успеа")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
      expect(await screen.findByText("1 прикачени")).toBeInTheDocument();
      // The old upload was refused, so a new one was started, sent and confirmed.
      expect(calls(fetchMock, "/photos")).toHaveLength(2);
      expect(storagePuts(fetchMock)).toHaveLength(2);
      const paths = confirmedPaths(fetchMock);
      expect(paths).toHaveLength(3);
      expect(paths[1]).toBe(paths[0]);
      expect(paths[2]).not.toBe(paths[0]);
    });
  });

  it("shows the progress as done / total while the batch runs", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const base = okFetch();
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/photos/confirm")) await gate;
      return base(url, init);
    }) as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(4));
    expect(await screen.findByText("0 / 4")).toBeInTheDocument();
    release();
    expect(await screen.findByText("4 прикачени")).toBeInTheDocument();
    expect(screen.queryByText("4 / 4")).not.toBeInTheDocument();
  });
});

describe("videos (0151)", () => {
  const clip = (name = "clip.mp4") => new File(["v"], name, { type: "video/mp4" });

  it("uploads a video next to the photos and confirms it with the guest's name", async () => {
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} features={{ photos: true, videoSeconds: 60 }} />);
    expect(screen.getByText(/Видеата можат да бидат до 1 минута/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Вашето име (не е задолжително)"), "Ана");
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), [clip(), ...photos(1)]);

    await waitFor(() => expect(screen.getByText("2 прикачени")).toBeInTheDocument());
    const start = fetchMock.mock.calls.find(([url]) => url === `/api/e/${TOKEN}/videos`)!;
    expect(JSON.parse(String((start[1] as RequestInit).body))).toEqual({ seconds: 12, bytes: 1 });
    const confirm = fetchMock.mock.calls.find(([url]) => url === `/api/e/${TOKEN}/videos/confirm`)!;
    expect(JSON.parse(String((confirm[1] as RequestInit).body))).toMatchObject({ consent: true, uploader_name: "Ана" });
    expect(JSON.parse(String((confirm[1] as RequestInit).body)).path).toMatch(/^pending\/e\//);
  });

  it("skips a video longer than the package allows and carries on with the rest", async () => {
    media.videoDuration.mockResolvedValueOnce(31);
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} features={{ photos: true, videoSeconds: 30 }} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), [clip(), ...photos(1)]);
    await waitFor(() => expect(screen.getByText("1 прикачени")).toBeInTheDocument());
    const skipped = within(screen.getByRole("list", { name: "Не може да се прикачат" })).getAllByRole("listitem");
    expect(skipped.map((li) => li.textContent)).toEqual(["clip.mp4Видеото е подолго од 30 секунди."]);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/videos"))).toBe(false);
    expect(screen.queryByRole("button", { name: "Обиди се повторно" })).not.toBeInTheDocument();
  });

  it("a video limit is a calm notice: the other videos wait, the photos still go, and retry sends the waiting ones", async () => {
    const LIMIT = "Прикачивте многу видеа - обидете се повторно за неколку минути.";
    let limited = true;
    const base = okFetch();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      if (url.endsWith("/videos") && limited) return Response.json({ error: LIMIT }, { status: 429 });
      return base(url, init);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} features={{ photos: true, videoSeconds: 60 }} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    const videoStarts = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/videos")).length;
    // Four videos first, then two photos. The page's first start goes alone and, refused, is asked once more
    // (it may have been counted on the hall's address); then b and c ask and are refused; the fourth never asks.
    await userEvent.upload(screen.getByLabelText(PICK), [clip("a.mp4"), clip("b.mp4"), clip("c.mp4"), clip("d.mp4"), ...photos(2)]);

    expect(await screen.findByText("2 прикачени, 4 чекаат")).toBeInTheDocument();
    expect(screen.getAllByText(LIMIT)).toHaveLength(1);
    expect(screen.getByText(LIMIT).closest(".ga-notice")).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Не успеаја" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Чекаат" })).getAllByRole("listitem").map((li) => li.textContent).sort()).toEqual([
      "a.mp4", "b.mp4", "c.mp4", "d.mp4",
    ]);
    expect(videoStarts()).toBe(4);

    limited = false;
    await userEvent.click(screen.getByRole("button", { name: "Обиди се повторно" }));
    expect(await screen.findByText("6 прикачени")).toBeInTheDocument();
    expect(videoStarts()).toBe(8);
    expect(screen.queryByText(LIMIT)).not.toBeInTheDocument();
  });

  it("has no length limit when the package sets none", async () => {
    media.videoDuration.mockResolvedValueOnce(600);
    global.fetch = okFetch() as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} features={{ photos: true, videoSeconds: null }} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), clip());
    await waitFor(() => expect(screen.getByText("1 прикачени")).toBeInTheDocument());
  });
});

describe("the first upload start of a page goes alone (it is what gives a new device its cookie)", () => {
  const starts = (fetchMock: ReturnType<typeof okFetch>) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/photos")).length;

  it("the other files start only once the first start was answered, then run side by side", async () => {
    let answerFirst!: () => void;
    const firstAnswered = new Promise<void>((resolve) => (answerFirst = resolve));
    let asked = 0;
    const base = okFetch();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      if (url.endsWith("/photos") && asked++ === 0) await firstAnswered;
      return base(url, init);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(4));

    await waitFor(() => expect(media.compressImage).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 20));
    expect(starts(fetchMock)).toBe(1);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/photos/confirm"))).toBe(false);

    answerFirst();
    expect(await screen.findByText("4 прикачени")).toBeInTheDocument();
    expect(starts(fetchMock)).toBe(4);
  });

  it("a first start refused by a limit is asked once more, and the upload goes through", async () => {
    let asked = 0;
    const base = okFetch();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      // No cookie yet: counted on the hall's shared address, which is used up.
      if (url.endsWith("/photos") && asked++ === 0) return Response.json({ error: "Прикачивте многу фотографии - обидете се повторно за неколку минути." }, { status: 429 });
      return base(url, init);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(2));
    expect(await screen.findByText("2 прикачени")).toBeInTheDocument();
    expect(starts(fetchMock)).toBe(3);
    expect(screen.queryByText(/Прикачивте многу/)).not.toBeInTheDocument();
  });

  it("opening the page only reads the list - nothing is uploaded or started", async () => {
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/e/${TOKEN}/mine`));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`/api/e/${TOKEN}/mine`]);
  });
});

describe("\"Вашите прикачени\" (decision 1c)", () => {
  const mine: Mine[] = [
    { id: "11111111-1111-4111-8111-111111111111", kind: "photo", url: "https://storage.test/p1", createdAt: "2026-11-28T20:00:00Z" },
    { id: "22222222-2222-4222-8222-222222222222", kind: "video", url: "https://storage.test/v1", createdAt: "2026-11-28T19:00:00Z" },
  ];
  const section = () => screen.getByRole("region", { name: "Вашите прикачени" });

  it("is not shown until this device has uploaded something", async () => {
    const fetchMock = okFetch();
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`/api/e/${TOKEN}/mine`));
    expect(screen.queryByText("Вашите прикачени")).not.toBeInTheDocument();
    // The page says a cookie remembers the device once something is uploaded.
    expect(screen.getByText(/Кога ќе прикачите нешто, овој уред се памети со колаче/)).toBeInTheDocument();
  });

  it("shows the device's own photos and videos, each with a delete button", async () => {
    global.fetch = okFetch({}, mine) as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await waitFor(() => expect(section()).toBeInTheDocument());
    expect(within(section()).getByRole("img", { name: "Фотографија" })).toHaveAttribute("src", "https://storage.test/p1");
    expect(within(section()).getByLabelText("Видео")).toHaveAttribute("src", "https://storage.test/v1#t=0.1");
    expect(within(section()).getAllByRole("button", { name: "Избриши" })).toHaveLength(2);
  });

  it("deletes one after a confirmation, and only that one", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    const fetchMock = okFetch({}, mine);
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await waitFor(() => expect(section()).toBeInTheDocument());
    const deletes = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE");

    // "Откажи" in the confirmation: nothing is sent.
    await userEvent.click(within(section()).getAllByRole("button", { name: "Избриши" })[0]);
    expect(confirm).toHaveBeenCalledWith("Да се избрише оваа фотографија? Ова не може да се врати.");
    expect(deletes()).toHaveLength(0);

    await userEvent.click(within(section()).getAllByRole("button", { name: "Избриши" })[0]);
    await waitFor(() => expect(within(section()).queryByRole("img", { name: "Фотографија" })).not.toBeInTheDocument());
    expect(deletes().map(([url]) => url)).toEqual([`/api/e/${TOKEN}/mine/${mine[0].id}`]);
    expect(within(section()).getByLabelText("Видео")).toBeInTheDocument();
    confirm.mockRestore();
  });

  it("drops a tile the couple already deleted (404) and keeps it when the delete fails", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let status = 500;
    const base = okFetch({}, mine);
    global.fetch = vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === "DELETE" ? Response.json({ error: "x" }, { status }) : base(url, init),
    ) as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await waitFor(() => expect(section()).toBeInTheDocument());

    await userEvent.click(within(section()).getAllByRole("button", { name: "Избриши" })[1]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Не успеа бришењето. Обидете се повторно.");
    expect(within(section()).getByLabelText("Видео")).toBeInTheDocument();

    status = 404;
    await userEvent.click(within(section()).getAllByRole("button", { name: "Избриши" })[1]);
    await waitFor(() => expect(within(section()).queryByLabelText("Видео")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it("appears after an upload: the list is read again after the first file and once the batch ends", async () => {
    const list: Mine[] = [];
    const base = okFetch();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url, init) => {
      if (url.endsWith("/mine")) return Response.json({ items: list, hasMore: false });
      if (url.endsWith("/photos/confirm")) list.push({ ...mine[0], id: crypto.randomUUID() });
      return base(url, init);
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} />);
    await userEvent.click(screen.getByLabelText(/Се согласувам/));
    await userEvent.upload(screen.getByLabelText(PICK), photos(2));
    await waitFor(() => expect(within(section()).getAllByRole("img", { name: "Фотографија" })).toHaveLength(2));
  });

  it("stays available when the package no longer takes uploads", async () => {
    global.fetch = okFetch({}, mine) as unknown as typeof fetch;
    render(<GuestAlbum token={TOKEN} features={{ photos: false, videoSeconds: 0 }} />);
    await waitFor(() => expect(section()).toBeInTheDocument());
    expect(within(section()).getAllByRole("button", { name: "Избриши" })).toHaveLength(2);
    // They are here because of the cookie, so the page still says so.
    expect(screen.getByText(/овој уред се памети со колаче/)).toBeInTheDocument();
  });
});

describe("package features (admin spec §4.4)", () => {
  it("shows a friendly locked state instead of the upload form when the album is off", () => {
    render(<GuestAlbum token={TOKEN} features={{ photos: false, videoSeconds: 30 }} />);
    expect(screen.getByText(/Споделувањето фотографии не е вклучено за овој настан/)).toBeInTheDocument();
    expect(screen.queryByLabelText(PICK)).not.toBeInTheDocument();
    // Nothing can be uploaded, so no cookie will remember the device.
    expect(screen.queryByText(/овој уред се памети со колаче/)).not.toBeInTheDocument();
  });

  it("offers photos only when the package allows no videos", () => {
    render(<GuestAlbum token={TOKEN} features={{ photos: true, videoSeconds: 0 }} />);
    expect(screen.getByLabelText("Изберете фотографии")).toHaveAttribute("accept", "image/*");
    expect(screen.queryByLabelText(PICK)).not.toBeInTheDocument();
  });

  it("no longer has a greeting form: greetings come with the invitation", () => {
    render(<GuestAlbum token={TOKEN} />);
    expect(screen.queryByRole("button", { name: "Испрати честитка" })).not.toBeInTheDocument();
    expect(screen.getByLabelText(PICK)).toHaveAttribute("accept", "image/*,video/*");
  });
});
