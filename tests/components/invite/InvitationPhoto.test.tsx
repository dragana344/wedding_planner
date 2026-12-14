import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { InvitationPhoto, isOptimizablePhoto } from "@/components/invite/InvitationPhoto";
import { FullInvitation } from "@/components/invite/FullInvitation";

// next/font is compiled by Next, not available under jsdom.
vi.mock("next/font/google", () => {
  const font = () => ({ className: "font", style: { fontFamily: "serif" } });
  return { Cormorant_Garamond: font, Marck_Script: font, Playfair_Display: font, EB_Garamond: font, Manrope: font, Amatic_SC: font, Caveat: font };
});

// perf p1 fix 2: the couple's photo goes through next/image only where
// next.config.mjs images.remotePatterns lets the optimizer serve it
// (public objects of the project's Storage origin); everything else stays a
// plain <img> with the same box.
const PROD = "https://abcdefgh.supabase.co";
const style = { display: "block", width: "min(62vw, 220px)", aspectRatio: "3 / 4", objectFit: "cover" as const, padding: 5 };

afterEach(() => vi.unstubAllEnvs());

describe("isOptimizablePhoto", () => {
  it("accepts a public object of the project's Storage origin", () => {
    expect(isOptimizablePhoto(`${PROD}/storage/v1/object/public/invitation-photos/e1-1700000000000.jpg`, PROD)).toBe(true);
  });
  it.each([
    ["a signed URL", `${PROD}/storage/v1/object/sign/invitation-photos/x.jpg?token=t`],
    ["a blob: preview", "blob:https://app.example/3f2c"],
    ["a data: preview", "data:image/jpeg;base64,AAAA"],
    ["another origin", "https://example.com/storage/v1/object/public/x.jpg"],
    ["a relative path", "/photo.jpg"],
  ])("refuses %s", (_name, src) => {
    expect(isOptimizablePhoto(src, PROD)).toBe(false);
  });
  it("refuses a local Storage origin (the optimizer will not fetch loopback)", () => {
    expect(isOptimizablePhoto("http://127.0.0.1:54321/storage/v1/object/public/b/x.jpg", "http://127.0.0.1:54321")).toBe(false);
  });
  it("refuses everything when the project origin is unknown", () => {
    expect(isOptimizablePhoto(`${PROD}/storage/v1/object/public/b/x.jpg`, undefined)).toBe(false);
  });
});

describe("InvitationPhoto", () => {
  it("renders next/image with sizes and the page's box for a public Storage photo, and falls back to the original on error", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", PROD);
    const src = `${PROD}/storage/v1/object/public/invitation-photos/e1-1.jpg`;
    const { container } = render(<InvitationPhoto src={src} style={style} preload={false} />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("data-nimg")).toBe("1");
    expect(img.getAttribute("sizes")).toBe("(max-width: 354px) 62vw, 220px");
    expect(img.getAttribute("src")).toContain("/_next/image?url=");
    expect(img.style.aspectRatio).toBe("3 / 4");
    expect(img.style.objectFit).toBe("cover");
    expect(img.style.width).toBe("min(62vw, 220px)");
    fireEvent.error(img);
    const after = container.querySelector("img")!;
    expect(after.getAttribute("data-nimg")).toBeNull();
    expect(after.getAttribute("src")).toBe(src);
  });
  it("keeps a plain <img> for a blob: preview", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", PROD);
    const { container } = render(<InvitationPhoto src="blob:https://app.example/3f2c" style={style} preload={false} />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("data-nimg")).toBeNull();
    expect(img.getAttribute("src")).toBe("blob:https://app.example/3f2c");
    expect(img.style.aspectRatio).toBe("3 / 4");
  });

  it("the invitation page draws its photo through it (and the couple's preview does too, without a preload)", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", PROD);
    const src = `${PROD}/storage/v1/object/public/invitation-photos/e1-1.jpg`;
    const invitation = {
      couple_names: "Ана и Марко", event_date: "2027-06-12", start_time: "18:00:00", venue_name: "Сала", room_names: [], template_id: "elegant-gold",
      message: null, photo_path: "e1-1.jpg", event_type: "wedding", agenda: [], locations: [], menus: [],
    };
    const { container } = render(<FullInvitation slug="s" invitation={invitation} photoUrl={src} />);
    const img = container.querySelector("img[data-nimg]") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.style.aspectRatio).toBe("3 / 4");
  });
});
