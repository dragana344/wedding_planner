import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GreetingsClient } from "@/components/couple/GreetingsClient";
import { LockedFeaturesProvider } from "@/components/shared/LockedFeaturesContext";
import type { Greeting } from "@/lib/media/greetings";

// C2/C7: the couple reads their guests' greetings and can hide or delete them.

const greeting = (id: string, over: Partial<Greeting> = {}): Greeting => ({
  id, guestId: null, firstName: "Ана", lastName: "Петрова", message: "Честито и среќен живот!", videoUrl: null, hidden: false,
  createdAt: "2027-06-12T20:15:00Z", ...over,
});

beforeEach(() => {
  global.fetch = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
});

describe("GreetingsClient", () => {
  it("shows each greeting with the guest's full name, message and date", () => {
    render(<GreetingsClient initialGreetings={[greeting("g1")]} />);
    const card = screen.getByTestId("greeting-g1");
    expect(within(card).getByText("Ана Петрова")).toBeInTheDocument();
    expect(within(card).getByText("Честито и среќен живот!")).toBeInTheDocument();
    expect(within(card).getByText("12.06.2027")).toBeInTheDocument();
  });

  it("plays a video greeting on demand", () => {
    render(<GreetingsClient initialGreetings={[greeting("g2", { videoUrl: "https://storage.test/v.mp4" })]} />);
    const video = screen.getByTestId("greeting-g2").querySelector("video")!;
    expect(video).toHaveAttribute("src", "https://storage.test/v.mp4");
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("preload", "none");
  });

  it("downloads one video through the same-origin route, named by the guest", () => {
    render(<GreetingsClient initialGreetings={[greeting("g5", { videoUrl: "https://storage.test/v.mp4" }), greeting("g6")]} />);
    const link = within(screen.getByTestId("greeting-g5")).getByRole("link", { name: "Преземи" });
    expect(link).toHaveAttribute("href", "/api/couple/greetings/g5/download");
    expect(link).toHaveAttribute("download");
    // A greeting without a video has nothing to download.
    expect(within(screen.getByTestId("greeting-g6")).queryByRole("link", { name: "Преземи" })).not.toBeInTheDocument();
  });

  it("explains the page, and who can see the greetings", () => {
    render(<GreetingsClient initialGreetings={[greeting("g7")]} />);
    expect(screen.getByText(/Секоја можете да ја преземете поединечно, или сите одеднаш како ZIP/)).toBeInTheDocument();
    expect(screen.getByText(/ги гледаат само организаторите/)).toBeInTheDocument();
  });

  it("offers the ZIP of the video greetings with a count and size, pinned to the page's moment", () => {
    render(<GreetingsClient initialGreetings={[greeting("g8")]} zip={{ count: 3, bytes: 5 * 1024 * 1024, parts: 1, before: "2027-06-12T20:00:00.000Z" }} />);
    const link = screen.getByRole("link", { name: "Преземи ги сите видео-честитки (ZIP)" });
    expect(link).toHaveAttribute("href", "/api/couple/greetings/zip?part=1&before=2027-06-12T20%3A00%3A00.000Z");
    expect(screen.getByText(/3 видеа · околу 5/)).toBeInTheDocument();
  });

  it("has no ZIP button when no greeting has a video", () => {
    render(<GreetingsClient initialGreetings={[greeting("g9")]} zip={{ count: 0, bytes: 0, parts: 0, before: "2027-06-12T20:00:00.000Z" }} />);
    expect(screen.queryByRole("link", { name: /ZIP/ })).not.toBeInTheDocument();
  });

  it("says so, in one line, when there are none", () => {
    render(<GreetingsClient initialGreetings={[]} />);
    expect(screen.getByText("Сè уште нема честитки.")).toBeInTheDocument();
  });

  it("hides and shows a greeting", async () => {
    render(<GreetingsClient initialGreetings={[greeting("g3")]} />);
    const card = screen.getByTestId("greeting-g3");
    await userEvent.click(within(card).getByRole("button", { name: "Скриј" }));
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/greetings/g3", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ hidden: true }) }));
    await waitFor(() => expect(within(card).getByText("Скриена")).toBeInTheDocument());
  });

  it("deletes a greeting after confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<GreetingsClient initialGreetings={[greeting("g4")]} />);
    await userEvent.click(within(screen.getByTestId("greeting-g4")).getByRole("button", { name: "Избриши" }));
    expect(global.fetch).toHaveBeenCalledWith("/api/couple/greetings/g4", expect.objectContaining({ method: "DELETE" }));
    await waitFor(() => expect(screen.queryByTestId("greeting-g4")).not.toBeInTheDocument());
  });

  it("in a locked section offers what still works (download, delete), not hiding, which the server refuses", () => {
    render(
      <LockedFeaturesProvider value={["guest_greetings"]}>
        <GreetingsClient initialGreetings={[greeting("g1", { videoUrl: "https://storage.test/v.mp4" })]} />
      </LockedFeaturesProvider>,
    );
    const card = screen.getByTestId("greeting-g1");
    expect(within(card).queryByRole("button", { name: "Скриј" })).toBeNull();
    expect(within(card).getByRole("link", { name: "Преземи" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Избриши" })).toBeInTheDocument();
  });
});
