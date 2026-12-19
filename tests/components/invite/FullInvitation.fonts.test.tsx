import { describe, it, expect, vi, beforeAll } from "vitest";

// perf p1 fix 1: the invitation families must stay exactly as they are
// (same subsets, weights, styles) but none may be preloaded, so a template only
// fetches the faces its own text uses. The manifest check (23 -> 7 preloaded
// files on /invite/[slug]) is done on the build; this is the cheap guard.
const calls = vi.hoisted(() => [] as Array<{ family: string; options: Record<string, unknown> }>);
vi.mock("next/font/google", () => {
  const make = (family: string) => (options: Record<string, unknown>) => {
    calls.push({ family, options });
    return { className: `cls-${family}`, style: { fontFamily: family } };
  };
  return {
    Cormorant_Garamond: make("Cormorant_Garamond"), Marck_Script: make("Marck_Script"), Playfair_Display: make("Playfair_Display"),
    EB_Garamond: make("EB_Garamond"), Manrope: make("Manrope"), Amatic_SC: make("Amatic_SC"),
  };
});

describe("FullInvitation fonts", () => {
  beforeAll(async () => {
    await import("@/components/invite/FullInvitation");
  });

  it("declares the six families it uses, with their subsets, weights and styles", () => {
    const byFamily = Object.fromEntries(calls.map((c) => [c.family, { subsets: c.options.subsets, weight: c.options.weight, style: c.options.style }]));
    const latinCyr = ["latin", "cyrillic"];
    expect(byFamily).toEqual({
      Cormorant_Garamond: { subsets: latinCyr, weight: ["400", "500", "600"], style: undefined },
      Marck_Script: { subsets: latinCyr, weight: "400", style: undefined },
      Playfair_Display: { subsets: latinCyr, weight: ["500", "600"], style: ["italic", "normal"] },
      EB_Garamond: { subsets: latinCyr, weight: ["400", "500", "600"], style: undefined },
      Manrope: { subsets: latinCyr, weight: ["400", "500", "600"], style: undefined },
      Amatic_SC: { subsets: latinCyr, weight: ["400", "700"], style: undefined },
    });
  });

  it("preloads none of them (the browser fetches only the faces the page text uses)", () => {
    expect(calls).toHaveLength(6);
    for (const c of calls) expect(c.options.preload, c.family).toBe(false);
  });

  it("keeps the font classes the couple's editor picks from", async () => {
    const { INVITATION_FONT_CLASSES } = await import("@/components/invite/FullInvitation");
    expect(Object.keys(INVITATION_FONT_CLASSES).sort()).toEqual(["classic", "hand", "modern", "script", "serif"]);
  });
});
