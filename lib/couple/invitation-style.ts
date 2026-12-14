// lib/couple/invitation-style.ts
// The fonts and colour palettes a couple may pick for their invitation, on top
// of the template. Pure data (no next/font, no server-only) so the couple's
// editor, the public page, the API schema and the tests share one list.
//
// `null` for either choice means "the template's own", which is what every
// invitation saved before this existed renders with.

export interface InvitationFontOption {
  id: string;
  name: string;
  /** Size of the couple's names at full width (px), see namesFontSize in FullInvitation. */
  displayFontSize: number;
  /** Roughly how wide one letter of the face is, in em. */
  displayGlyphEm: number;
}

// Only families with a Cyrillic subset (couple names are usually Macedonian).
// Great Vibes is left out on purpose: it has no Cyrillic glyphs.
export const INVITATION_FONTS = [
  { id: "script", name: "Ракопис", displayFontSize: 54, displayGlyphEm: 0.56 },
  { id: "serif", name: "Елегантен курзив", displayFontSize: 48, displayGlyphEm: 0.6 },
  { id: "classic", name: "Класичен", displayFontSize: 40, displayGlyphEm: 0.52 },
  { id: "modern", name: "Модерен", displayFontSize: 40, displayGlyphEm: 0.6 },
  { id: "hand", name: "Рачно пишан", displayFontSize: 68, displayGlyphEm: 0.36 },
] as const satisfies readonly InvitationFontOption[];

export type InvitationFontId = (typeof INVITATION_FONTS)[number]["id"];
export const INVITATION_FONT_IDS = INVITATION_FONTS.map((f) => f.id) as [InvitationFontId, ...InvitationFontId[]];

export interface InvitationPalette {
  id: string;
  name: string;
  /** CSS background of the page. */
  background: string;
  /** The colours the background goes between (a flat one has one), for contrast checks. */
  backgroundStops: readonly string[];
  textColor: string;
  mutedColor: string;
  /** Hairlines, the photo arch and the motifs. */
  lineColor: string;
  /** The RSVP card: always light, the form's own neutral greys sit on it. */
  cardBg: string;
  /** Answer buttons on the card (white text on them) and the card's headings. */
  rsvpAccent: string;
}

// Every pair is held to WCAG AA (4.5:1) by tests/lib/pure/invitation-style.test.ts.
export const INVITATION_PALETTES = [
  { id: "ivory-gold", name: "Слонова коска и злато", background: "#F5EFE4", backgroundStops: ["#F5EFE4"], textColor: "#3A2E1F", mutedColor: "#6E5E45", lineColor: "#B8913A", cardBg: "#FFFBF3", rsvpAccent: "#8C6A22" },
  { id: "blush-rose", name: "Нежна роза", background: "linear-gradient(180deg, #FBF1EF 0%, #F5DEDA 100%)", backgroundStops: ["#FBF1EF", "#F5DEDA"], textColor: "#7A3B42", mutedColor: "#7E4A51", lineColor: "#D9A5AB", cardBg: "#FFFFFF", rsvpAccent: "#7A3B42" },
  { id: "sage", name: "Жалфија", background: "linear-gradient(180deg, #EEF2E6 0%, #E1E9D3 100%)", backgroundStops: ["#EEF2E6", "#E1E9D3"], textColor: "#2F3B24", mutedColor: "#4F5E3E", lineColor: "#8FA173", cardBg: "#FAFCF5", rsvpAccent: "#4F5D3A" },
  { id: "dusty-blue", name: "Прашно сина", background: "linear-gradient(180deg, #F4F9FD 0%, #E7F1FA 100%)", backgroundStops: ["#F4F9FD", "#E7F1FA"], textColor: "#2F5578", mutedColor: "#3F6489", lineColor: "#9FBFDD", cardBg: "#FFFFFF", rsvpAccent: "#2F5578" },
  { id: "charcoal", name: "Јаглен", background: "#FAFAF9", backgroundStops: ["#FAFAF9"], textColor: "#2C2C2C", mutedColor: "#5E5E5E", lineColor: "#BDBDBD", cardBg: "#FFFFFF", rsvpAccent: "#2C2C2C" },
  { id: "forest", name: "Шумско зелена", background: "linear-gradient(180deg, #4F5D3A 0%, #3E4A2C 100%)", backgroundStops: ["#4F5D3A", "#3E4A2C"], textColor: "#F3EEDF", mutedColor: "#E4DDC8", lineColor: "#C9BC94", cardBg: "#F3EEDF", rsvpAccent: "#4F5D3A" },
  { id: "burgundy", name: "Бордо", background: "linear-gradient(180deg, #5A1F2E 0%, #4A1825 100%)", backgroundStops: ["#5A1F2E", "#4A1825"], textColor: "#FBF1EF", mutedColor: "#EBD3D6", lineColor: "#D9A5AB", cardBg: "#FBF1EF", rsvpAccent: "#5A1F2E" },
] as const satisfies readonly InvitationPalette[];

export type InvitationPaletteId = (typeof INVITATION_PALETTES)[number]["id"];
export const INVITATION_PALETTE_IDS = INVITATION_PALETTES.map((p) => p.id) as [InvitationPaletteId, ...InvitationPaletteId[]];

/** An unknown or missing id is "the template's own" (null), never an error. */
export function getInvitationFont(id: string | null | undefined): InvitationFontOption | null {
  return INVITATION_FONTS.find((f) => f.id === id) ?? null;
}

export function getInvitationPalette(id: string | null | undefined): InvitationPalette | null {
  return INVITATION_PALETTES.find((p) => p.id === id) ?? null;
}

/** WCAG relative luminance of "#RRGGBB". */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** WCAG contrast ratio of two "#RRGGBB" colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
