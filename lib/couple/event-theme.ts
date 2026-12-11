// lib/couple/event-theme.ts
// The couple's colour theme: one colour picked from a few approved ones, and
// the whole look (the couple's panel, the public invitation, the guest pages)
// takes its shade. Pure data, no server-only, so the picker, the layout, the
// API schema and the tests share one list.
//
// There is ONE colour system, not two: the ids are the invitation's palette
// ids (lib/couple/invitation-style.ts), so a theme picked here recolours the
// invitation with the very palette the invitation editor offers. What this
// file adds are the panel's tokens (--cs-* of components/seating/couple-seating.css)
// for each of those colours.
//
// `null` is "the standard for the event's type": ivory/gold for a wedding
// (exactly the panel's look before themes), and a standard of their own for a
// birthday and a christening.

import { contrastRatio, getInvitationPalette } from "@/lib/couple/invitation-style";

export { contrastRatio };

export interface EventTheme {
  id: string;
  name: string;
  /** --cs-gold: accents, rules, dots (decorative; never carries text). */
  gold: string;
  /** --cs-gold-dark: accent text (titles, eyebrows, links) on card, tint and canvas. */
  goldDark: string;
  /** --cs-gold-tint: soft fills. */
  goldTint: string;
  /** --cs-ink: body text. */
  ink: string;
  /** --cs-muted: quiet text. */
  muted: string;
  /** --cs-line: hairlines and borders. */
  line: string;
  /** --cs-card: the cards' surface. */
  card: string;
  /** The page behind the cards. */
  canvas: string;
  /** The primary buttons' gradient, and the text on it. */
  btnFrom: string;
  btnTo: string;
  onBtn: string;
}

// Every text pair is held to WCAG AA (4.5:1) by tests/lib/pure/event-theme.test.ts,
// measured on the values below, which are the values the page renders.
export const EVENT_THEMES = [
  { id: "ivory-gold", name: "Слонова коска и злато", gold: "#c9a24a", goldDark: "#86671f", goldTint: "#faf3e2", ink: "#2e2617", muted: "#756a54", line: "#eaddbf", card: "#fffdf8", canvas: "#f7f4ee", btnFrom: "#c9a24a", btnTo: "#a8822f", onBtn: "#1b1508" },
  { id: "blush-rose", name: "Нежна роза", gold: "#db7683", goldDark: "#823540", goldTint: "#f8ecee", ink: "#2d1518", muted: "#6d4046", line: "#edc5ca", card: "#fefbfb", canvas: "#f9f1f2", btnFrom: "#9c3a47", btnTo: "#7f2f39", onBtn: "#ffffff" },
  { id: "sage", name: "Жалфија", gold: "#7ba267", goldDark: "#415a35", goldTint: "#f1f7ed", ink: "#1e2a19", muted: "#526549", line: "#d3e9c9", card: "#fcfefb", canvas: "#f4f8f2", btnFrom: "#537740", btnTo: "#405d32", onBtn: "#ffffff" },
  { id: "dusty-blue", name: "Прашно сина", gold: "#6597c3", goldDark: "#254f74", goldTint: "#ecf3f8", ink: "#16222c", muted: "#42586c", line: "#c6daec", card: "#fbfdfe", canvas: "#f1f5f9", btnFrom: "#376995", btnTo: "#265278", onBtn: "#ffffff" },
  { id: "charcoal", name: "Јаглен", gold: "#85807a", goldDark: "#4b4744", goldTint: "#f5f2ef", ink: "#25211d", muted: "#595754", line: "#e4d9ce", card: "#fdfcfc", canvas: "#f7f5f3", btnFrom: "#5b5752", btnTo: "#403d3a", onBtn: "#ffffff" },
  { id: "forest", name: "Шумско зелена", gold: "#459275", goldDark: "#205b45", goldTint: "#edf8f4", ink: "#172b24", muted: "#45685b", line: "#c7eadd", card: "#fbfefd", canvas: "#f1f8f6", btnFrom: "#2e765b", btnTo: "#215e48", onBtn: "#ffffff" },
  { id: "burgundy", name: "Бордо", gold: "#ab3659", goldDark: "#6b1932", goldTint: "#f9ecf0", ink: "#2e151c", muted: "#6f3e4d", line: "#edc4d0", card: "#fefbfc", canvas: "#f9f0f3", btnFrom: "#912747", btnTo: "#6b1932", onBtn: "#ffffff" },
] as const satisfies readonly EventTheme[];

export type EventThemeId = (typeof EVENT_THEMES)[number]["id"];
export const EVENT_THEME_IDS = EVENT_THEMES.map((t) => t.id) as [EventThemeId, ...EventThemeId[]];

/** The standard theme of an event type (the one `theme_id = null` means). */
export const DEFAULT_THEME_BY_TYPE: Record<string, EventThemeId> = {
  wedding: "ivory-gold",
  birthday: "blush-rose",
  baptism: "dusty-blue",
};
const FALLBACK_THEME: EventThemeId = "ivory-gold";

export function defaultThemeIdFor(eventType: string | null | undefined): EventThemeId {
  return DEFAULT_THEME_BY_TYPE[eventType ?? ""] ?? FALLBACK_THEME;
}

export function getEventTheme(id: string | null | undefined): EventTheme | null {
  return EVENT_THEMES.find((t) => t.id === id) ?? null;
}

/**
 * The theme an event shows: the couple's own pick, else the standard of its
 * type. An id that is no longer approved is the standard, never an error.
 */
export function resolveEventTheme(eventType: string | null | undefined, themeId: string | null | undefined): EventTheme {
  return getEventTheme(themeId) ?? getEventTheme(defaultThemeIdFor(eventType))!;
}

/** True when the couple picked a colour (the standard is the absence of a pick). */
export function isExplicitTheme(themeId: string | null | undefined): boolean {
  return getEventTheme(themeId) !== null;
}

/** The invitation's saved choice "the design's own colours", over the event's colour. */
export const ORIGINAL_PALETTE_ID = "design";

/**
 * The invitation palette a theme gives the public invitation: only a pick the
 * couple made (an event on its standard keeps the template's own colours, as
 * every invitation saved before themes did), and never over a palette the
 * couple chose in the invitation editor (including the design's own colours).
 */
export function invitationPaletteFor(savedPaletteId: string | null | undefined, themeId: string | null | undefined): string | null {
  if (savedPaletteId === ORIGINAL_PALETTE_ID) return null;
  // A palette id that is no longer approved counts as none, as in the editor.
  return getInvitationPalette(savedPaletteId)?.id ?? (isExplicitTheme(themeId) ? (themeId as string) : null);
}

/**
 * The --ct-* custom properties a theme sets on the panel's root. The panel's
 * own --cs-* tokens read them (components/couple/theme/event-theme.css), so
 * switching theme, even live in the picker, is swapping these.
 */
export function themeCssVars(theme: EventTheme): Record<string, string> {
  return {
    "--ct-gold": theme.gold,
    "--ct-gold-dark": theme.goldDark,
    "--ct-gold-tint": theme.goldTint,
    "--ct-ink": theme.ink,
    "--ct-muted": theme.muted,
    "--ct-line": theme.line,
    "--ct-card": theme.card,
    "--ct-canvas": theme.canvas,
    "--ct-btn-from": theme.btnFrom,
    "--ct-btn-to": theme.btnTo,
    "--ct-on-btn": theme.onBtn,
  };
}

/** Whether a theme also replaces the shell's gold family (every theme but ivory/gold, which that family already is). */
export function recolorsGold(themeId: string): boolean {
  return themeId !== "ivory-gold";
}

/** Every text pair of a theme with the ratio it must reach, for the test and the picker's own check. */
export function themeTextPairs(theme: EventTheme): { name: string; fg: string; bg: string; min: number }[] {
  const pairs: { name: string; fg: string; bg: string; min: number }[] = [];
  for (const [bgName, bg] of [["card", theme.card], ["tint", theme.goldTint], ["canvas", theme.canvas]] as const) {
    pairs.push({ name: `ink on ${bgName}`, fg: theme.ink, bg, min: 4.5 });
    pairs.push({ name: `muted on ${bgName}`, fg: theme.muted, bg, min: 4.5 });
    pairs.push({ name: `accent text on ${bgName}`, fg: theme.goldDark, bg, min: 4.5 });
  }
  // The guest album page (cream, white text on its accent buttons) reads the accent text colour as --ga-gold-dark.
  pairs.push({ name: "accent text on white", fg: theme.goldDark, bg: "#ffffff", min: 4.5 });
  pairs.push({ name: "white on accent text colour", fg: "#ffffff", bg: theme.goldDark, min: 4.5 });
  pairs.push({ name: "button text on button start", fg: theme.onBtn, bg: theme.btnFrom, min: 4.5 });
  pairs.push({ name: "button text on button end", fg: theme.onBtn, bg: theme.btnTo, min: 4.5 });
  // Large numbers (the checklist score) take the button's end colour: large text needs 3:1.
  pairs.push({ name: "large number on card", fg: theme.btnTo, bg: theme.card, min: 3 });
  return pairs;
}
