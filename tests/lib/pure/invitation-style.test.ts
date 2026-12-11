import { describe, it, expect } from "vitest";
import {
  INVITATION_FONTS,
  INVITATION_PALETTES,
  contrastRatio,
  getInvitationFont,
  getInvitationPalette,
} from "@/lib/couple/invitation-style";

const AA = 4.5;

describe("invitation palettes", () => {
  it("has a handful of palettes with unique ids", () => {
    expect(INVITATION_PALETTES.length).toBeGreaterThanOrEqual(5);
    expect(new Set(INVITATION_PALETTES.map((p) => p.id)).size).toBe(INVITATION_PALETTES.length);
  });

  for (const palette of INVITATION_PALETTES) {
    describe(palette.id, () => {
      it("keeps text and muted text readable on every stop of the background", () => {
        for (const stop of palette.backgroundStops) {
          expect(contrastRatio(palette.textColor, stop), `text on ${stop}`).toBeGreaterThanOrEqual(AA);
          expect(contrastRatio(palette.mutedColor, stop), `muted on ${stop}`).toBeGreaterThanOrEqual(AA);
        }
      });

      it("keeps the RSVP card legible: white text on the accent, accent and the form's greys on the card", () => {
        expect(contrastRatio("#FFFFFF", palette.rsvpAccent), "white on accent").toBeGreaterThanOrEqual(AA);
        expect(contrastRatio(palette.rsvpAccent, palette.cardBg), "accent on card").toBeGreaterThanOrEqual(AA);
        // RsvpForm's unselected answer buttons use a fixed grey (#3f3f46) on the card.
        expect(contrastRatio("#3F3F46", palette.cardBg), "form text on card").toBeGreaterThanOrEqual(AA);
        // Small print and errors in RsvpForm / InvitationGreeting (text-neutral-600, text-red-700) and the album card (accent text).
        expect(contrastRatio("#525252", palette.cardBg), "small print on card").toBeGreaterThanOrEqual(AA);
        expect(contrastRatio("#B91C1C", palette.cardBg), "error on card").toBeGreaterThanOrEqual(AA);
      });

      it("uses a background written as its stops", () => {
        for (const stop of palette.backgroundStops) expect(palette.background).toContain(stop);
      });
    });
  }
});

describe("invitation fonts and lookups", () => {
  it("has unique font ids with sizes the names fitting can use", () => {
    expect(new Set(INVITATION_FONTS.map((f) => f.id)).size).toBe(INVITATION_FONTS.length);
    for (const font of INVITATION_FONTS) {
      expect(font.displayFontSize).toBeGreaterThan(20);
      expect(font.displayGlyphEm).toBeGreaterThan(0.2);
    }
  });

  it("treats an unknown or missing id as the template's own", () => {
    expect(getInvitationFont(null)).toBeNull();
    expect(getInvitationFont("nope")).toBeNull();
    expect(getInvitationPalette(undefined)).toBeNull();
    expect(getInvitationPalette("sage")?.id).toBe("sage");
    expect(getInvitationFont("serif")?.id).toBe("serif");
  });
});
