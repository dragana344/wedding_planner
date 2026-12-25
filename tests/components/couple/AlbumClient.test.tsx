import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AlbumClient } from "@/components/couple/AlbumClient";
import { LockedFeaturesProvider } from "@/components/shared/LockedFeaturesContext";
import type { EventPhoto } from "@/lib/media/photos";

// C3/C10: the couple's album - browse, filter, preview, hide, delete, download.

const photo = (id: string, uploaderName: string | null, createdAt: string, hidden = false): EventPhoto => ({
  id, kind: "photo", url: `https://storage.test/${id}.jpg`, width: 800, height: 600, uploaderName, hidden, createdAt, bytes: 1000,
});

// Newest first, as the server lists them.
const PHOTOS = [
  photo("p3", "Тетка Роса", "2027-06-13T01:00:00Z"),
  photo("p2", "Вујко Ацо", "2027-06-12T21:00:00Z"),
  photo("p1", "Тетка Роса", "2027-06-12T20:00:00Z"),
];
const USAGE = { limitBytes: 5 * 1024 ** 3, photoBytes: 3000, videoBytes: 0 };
// The ZIP part links carry the moment the page rendered (lib/media/download-pin.ts).
const PIN = "2027-07-01T10:00:00.000Z";

function renderAlbum(props: Partial<Parameters<typeof AlbumClient>[0]> = {}) {
  return render(
    <AlbumClient initialPhotos={PHOTOS} hasMore={false} usage={USAGE} zipParts={1} zipBefore={PIN} guestPath="/e/abc" canPrintQr {...props} />,
  );
}

beforeEach(() => {
  global.fetch = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
});

describe("AlbumClient", () => {
  it("shows every photo and filters by who uploaded it", async () => {
    renderAlbum();
    expect(screen.getAllByRole("img", { name: /Фотографија од/ })).toHaveLength(3);
    await userEvent.selectOptions(screen.getByLabelText("Прикачил"), "Тетка Роса");
    expect(screen.getAllByRole("img", { name: /Фотографија од/ })).toHaveLength(2);
  });

  // T0.8
  it("offers QR cards only when the package has them, and no link when there is none", () => {
    const { rerender } = renderAlbum();
    const album = (props: Partial<Parameters<typeof AlbumClient>[0]>) => (
      <AlbumClient initialPhotos={PHOTOS} hasMore={false} usage={USAGE} zipParts={1} zipBefore={PIN} guestPath="/e/abc" canPrintQr {...props} />
    );
    expect(screen.getByRole("link", { name: "Печати QR картички" })).toBeInTheDocument();
    rerender(album({ canPrintQr: false }));
    expect(screen.queryByRole("link", { name: "Печати QR картички" })).toBeNull();
    expect(screen.getByRole("button", { name: "Копирај линк" })).toBeInTheDocument();
    rerender(album({ guestPath: null }));
    expect(screen.queryByText("Гостите прикачуваат тука")).toBeNull();
  });

  it("hides a photo and marks it as hidden", async () => {
    renderAlbum();
    const card = screen.getByTestId("photo-p2");
    await userEvent.click(within(card).getByRole("button", { name: "Скриј" }));
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/album/photos/p2", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ hidden: true }) }));
    await waitFor(() => expect(within(card).getByText("Скриена")).toBeInTheDocument());
    expect(within(card).getByRole("button", { name: "Прикажи" })).toBeInTheDocument();
  });

  it("deletes a photo after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderAlbum();
    await userEvent.click(within(screen.getByTestId("photo-p1")).getByRole("button", { name: "Избриши" }));
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/album/photos/p1", expect.objectContaining({ method: "DELETE" }));
    await waitFor(() => expect(screen.queryByTestId("photo-p1")).not.toBeInTheDocument());
  });

  it("keeps the photo when deletion is not confirmed", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderAlbum();
    await userEvent.click(within(screen.getByTestId("photo-p1")).getByRole("button", { name: "Избриши" }));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(screen.getByTestId("photo-p1")).toBeInTheDocument();
  });

  it("downloads a single photo through the same-origin route, not the cross-origin Storage URL", async () => {
    renderAlbum();
    await userEvent.click(screen.getByRole("button", { name: "Отвори фотографија од Вујко Ацо" }));
    const link = within(screen.getByRole("dialog")).getByRole("link", { name: "Преземи" });
    expect(link).toHaveAttribute("href", "/api/couple/album/photos/p2/download");
    expect(link).toHaveAttribute("download");
  });

  it("opens a preview and closes it with Escape", async () => {
    renderAlbum();
    await userEvent.click(screen.getByRole("button", { name: "Отвори фотографија од Вујко Ацо" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("offers the download in parts when the album is large", () => {
    renderAlbum({ zipParts: 2 });
    expect(screen.getByRole("link", { name: "Преземи ги сите (дел 1 од 2)" })).toHaveAttribute("href", `/api/couple/album/zip?part=1&before=${encodeURIComponent(PIN)}`);
    expect(screen.getByRole("link", { name: "Преземи ги сите (дел 2 од 2)" })).toHaveAttribute("href", `/api/couple/album/zip?part=2&before=${encodeURIComponent(PIN)}`);
  });

  it("offers a single download for a small album and none for an empty one", () => {
    const { unmount } = renderAlbum();
    expect(screen.getByRole("link", { name: "Преземи ги сите" })).toHaveAttribute("href", `/api/couple/album/zip?part=1&before=${encodeURIComponent(PIN)}`);
    unmount();
    renderAlbum({ initialPhotos: [], zipParts: 0 });
    expect(screen.queryByRole("link", { name: /Преземи ги сите/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Сè уште нема фотографии/)).toBeInTheDocument();
  });

  it("shows the guests' link and QR code with the way to print cards", async () => {
    renderAlbum();
    expect(screen.getByText(`${window.location.origin}/e/abc`)).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: "QR код за гостите" })).toHaveAttribute("src", expect.stringMatching(/^data:image\/png/));
    expect(screen.getByRole("link", { name: "Печати QR картички" })).toHaveAttribute("href", "/couple/album/qr");
  });

  it("loads older photos", async () => {
    global.fetch = vi.fn(async () => Response.json({ photos: [photo("p0", null, "2027-06-12T19:00:00Z")], hasMore: false })) as unknown as typeof fetch;
    renderAlbum({ hasMore: true });
    await userEvent.click(screen.getByRole("button", { name: "Прикажи уште" }));
    await waitFor(() => expect(screen.getByTestId("photo-p0")).toBeInTheDocument());
    expect(global.fetch).toHaveBeenCalledWith(`/api/couple/album/photos?before=${encodeURIComponent("2027-06-12T20:00:00Z")}`);
    expect(screen.queryByRole("button", { name: "Прикажи уште" })).not.toBeInTheDocument();
  });

  it("shows a guest's video next to the photos and plays it in the preview (0151)", async () => {
    const video: EventPhoto = { ...photo("v1", "Ана", "2027-06-13T02:00:00Z"), kind: "video", url: "https://storage.test/v1.mp4" };
    renderAlbum({ initialPhotos: [video, ...PHOTOS] });
    expect(within(screen.getByTestId("photo-v1")).getByText("▶ Видео")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Отвори видео од Ана" }));
    const dialog = screen.getByRole("dialog", { name: "Преглед на видео" });
    expect(dialog.querySelector("video")).toHaveAttribute("src", "https://storage.test/v1.mp4");
    expect(within(dialog).queryByRole("img")).not.toBeInTheDocument();
  });

  it("in a locked section offers what still works (open, delete), not hiding, which the server refuses", () => {
    render(
      <LockedFeaturesProvider value={["photo_album"]}>
        <AlbumClient initialPhotos={PHOTOS} hasMore={false} usage={USAGE} zipParts={1} zipBefore={PIN} guestPath={null} canPrintQr={false} />
      </LockedFeaturesProvider>,
    );
    const card = screen.getByTestId("photo-p2");
    expect(within(card).queryByRole("button", { name: "Скриј" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Избриши" })).toBeInTheDocument();
  });
});
