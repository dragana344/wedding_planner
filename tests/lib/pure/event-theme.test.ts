import { describe, it, expect } from "vitest";
import {
  DEFAULT_THEME_BY_TYPE,
  EVENT_THEMES,
  EVENT_THEME_IDS,
  contrastRatio,
  defaultThemeIdFor,
  getEventTheme,
  invitationPaletteFor,
  isExplicitTheme,
  resolveEventTheme,
  themeCssVars,
  themeTextPairs,
} from "@/lib/couple/event-theme";
import { INVITATION_PALETTE_IDS } from "@/lib/couple/invitation-style";

describe("event themes", () => {
  it("offers 6 to 8 approved colours with unique ids", () => {
    expect(EVENT_THEMES.length).toBeGreaterThanOrEqual(6);
    expect(EVENT_THEMES.length).toBeLessThanOrEqual(8);
    expect(new Set(EVENT_THEME_IDS).size).toBe(EVENT_THEMES.length);
  });

  it("is one colour system with the invitation's palettes: every theme id is a palette id", () => {
    for (const id of EVENT_THEME_IDS) expect(INVITATION_PALETTE_IDS as readonly string[]).toContain(id);
  });

  it("keeps ivory/gold exactly the panel's own tokens (the wedding standard)", () => {
    const t = getEventTheme("ivory-gold")!;
    expect([t.gold, t.goldDark, t.goldTint, t.ink, t.muted, t.line, t.card]).toEqual([
      "#c9a24a", "#86671f", "#faf3e2", "#2e2617", "#756a54", "#eaddbf", "#fffdf8",
    ]);
    // And its bright gold buttons, with dark text so that they pass AA.
    expect([t.btnFrom, t.btnTo, t.onBtn]).toEqual(["#c9a24a", "#a8822f", "#1b1508"]);
  });

  it("gives a wedding, a birthday and a christening each their own standard", () => {
    expect(defaultThemeIdFor("wedding")).toBe("ivory-gold");
    expect(new Set(Object.values(DEFAULT_THEME_BY_TYPE)).size).toBe(Object.keys(DEFAULT_THEME_BY_TYPE).length);
    expect(defaultThemeIdFor("birthday")).not.toBe(defaultThemeIdFor("wedding"));
    expect(defaultThemeIdFor("baptism")).not.toBe(defaultThemeIdFor("wedding"));
    expect(defaultThemeIdFor("conference")).toBe("ivory-gold");
    expect(defaultThemeIdFor(null)).toBe("ivory-gold");
  });

  it("resolves a pick, else the type's standard, and an unknown id is the standard", () => {
    expect(resolveEventTheme("wedding", "sage").id).toBe("sage");
    expect(resolveEventTheme("birthday", null).id).toBe(defaultThemeIdFor("birthday"));
    expect(resolveEventTheme("wedding", "retired-id").id).toBe("ivory-gold");
    expect(isExplicitTheme("sage")).toBe(true);
    expect(isExplicitTheme(null)).toBe(false);
    expect(isExplicitTheme("retired-id")).toBe(false);
  });

  it("recolours an invitation only with a pick, and never over the palette the couple chose for it", () => {
    expect(invitationPaletteFor(null, null)).toBeNull();
    expect(invitationPaletteFor(null, "retired-id")).toBeNull();
    expect(invitationPaletteFor(null, "sage")).toBe("sage");
    expect(invitationPaletteFor("burgundy", "sage")).toBe("burgundy");
  });

  it("keeps the design's own colours when the couple asked for them", () => {
    expect(invitationPaletteFor("design", "sage")).toBeNull();
    expect(invitationPaletteFor("design", null)).toBeNull();
  });

  it("treats a retired palette id as no palette, like the editor", () => {
    expect(invitationPaletteFor("retired-id", "sage")).toBe("sage");
    expect(invitationPaletteFor("retired-id", null)).toBeNull();
  });

  it("writes every colour as a --ct-* variable", () => {
    const vars = themeCssVars(EVENT_THEMES[1]);
    expect(Object.keys(vars).every((k) => k.startsWith("--ct-"))).toBe(true);
    expect(Object.values(vars).every((v) => /^#[0-9a-f]{6}$/.test(v))).toBe(true);
  });
});

describe("WCAG AA for the text of every theme (computed, not eyeballed)", () => {
  for (const theme of EVENT_THEMES) {
    describe(theme.id, () => {
      for (const pair of themeTextPairs(theme)) {
        it(`${pair.name} reaches ${pair.min}:1`, () => {
          expect(contrastRatio(pair.fg, pair.bg), `${pair.fg} on ${pair.bg}`).toBeGreaterThanOrEqual(pair.min);
        });
      }
    });
  }

  it("really measures: a known failing pair is below AA", () => {
    expect(contrastRatio("#c9a24a", "#fffdf8")).toBeLessThan(4.5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 0);
  });
});
