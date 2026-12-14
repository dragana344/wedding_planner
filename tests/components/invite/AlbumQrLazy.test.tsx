import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";

// The qrcode library is its own chunk, fetched when the album's QR is drawn,
// not with the invitation's first load.
beforeEach(() => vi.resetModules());
afterEach(() => {
  cleanup();
  vi.doUnmock("qrcode");
});

const show = async () => {
  const { AlbumQr } = await import("@/components/invite/AlbumQr");
  return render(<AlbumQr albumPath="/e/tok" color="#000" mutedColor="#000" lineColor="#000" cardBg="#fff" />);
};

describe("album QR on the invitation", () => {
  it("does not import qrcode statically", () => {
    const src = readFileSync(resolve(process.cwd(), "components/invite/AlbumQr.tsx"), "utf8");
    expect(src).not.toMatch(/from "qrcode"/);
    expect(src).toMatch(/import\("qrcode"\)/);
  });

  it("holds the code's 168px box until it is drawn", async () => {
    const { container } = await show();
    const box = container.querySelector<HTMLElement>('div[aria-hidden="true"]');
    expect(box?.style.height).toBe("168px");
    const code = await screen.findByRole("img", { name: /QR-код/ });
    expect(code.style.height).toBe("168px");
    expect(code.querySelector("svg")).not.toBeNull();
  });

  it("keeps the album link when the library does not load", async () => {
    let asked = 0;
    vi.doMock("qrcode", () => {
      asked++;
      throw new Error("chunk failed");
    });
    await show();
    await vi.waitFor(() => expect(asked).toBe(1));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.getByRole("link").getAttribute("href")).toMatch(/\/e\/tok$/);
    expect(screen.queryByRole("img", { name: /QR-код/ })).toBeNull();
  });
});
