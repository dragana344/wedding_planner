"use client";

import {
  Cormorant_Garamond,
  Marck_Script,
  Playfair_Display,
  EB_Garamond,
  Manrope,
  Amatic_SC,
} from "next/font/google";
import Link from "next/link";
import { useState } from "react";
import { RsvpForm } from "./RsvpForm";
import { StickyAnswer } from "./StickyAnswer";
import { InvitationPhoto } from "./InvitationPhoto";
import { AlbumQr } from "./AlbumQr";
import type { Invitee } from "@/lib/couple/rsvp";
import { RSVP_EVENT_CANCELLED_MESSAGE, type InvitationPhase } from "@/lib/rsvp-deadline";
import type { InvitationGreetingState } from "@/lib/couple/invite-greetings";
import { CountdownTimer, DayBanner, formatMkDate, formatMkWeekday } from "./countdown";
import { SeatFinder, SeatDisplay, type SeatView } from "./SeatFinder";
import { COURSE_LABELS, COURSE_ORDER, mapsHref } from "@/lib/couple/invitation-program";
import { FloralCorner, FloralHeart, SwanHeart, GoldFrameCorner, MinimalRule, WatercolorWash, RusticSprig } from "./motifs";
import type { PublicInvitation } from "@/lib/couple/invitations";
import { skopjeWallClockToUtcIso } from "@/lib/date";
import { getInvitationFont, getInvitationPalette } from "@/lib/couple/invitation-style";

// Every display/body font below is chosen for confirmed Cyrillic glyph
// support (checked against next/font/google's subset typings) — couple
// names, venue names, and messages are routinely Macedonian Cyrillic, and a
// latin-only font silently falls back to a generic system face for those
// characters instead of erroring, which is easy to miss without checking.
// preload: false — a template uses two or three of these six families, but
// next/font cannot tell which: the preload links come from the module graph,
// so with the default every invitation preloaded them all. The
// @font-face rules (families, weights, styles, unicode-range subsets) are
// unchanged; the browser now downloads only the faces the text on the page
// actually uses.
const cormorant = Cormorant_Garamond({ subsets: ["latin", "cyrillic"], weight: ["400", "500", "600"], preload: false });
const marckScript = Marck_Script({ subsets: ["latin", "cyrillic"], weight: "400", preload: false });
const playfair = Playfair_Display({ subsets: ["latin", "cyrillic"], weight: ["500", "600"], style: ["italic", "normal"], preload: false });
const ebGaramond = EB_Garamond({ subsets: ["latin", "cyrillic"], weight: ["400", "500", "600"], preload: false });
const manrope = Manrope({ subsets: ["latin", "cyrillic"], weight: ["400", "500", "600"], preload: false });
const amaticSc = Amatic_SC({ subsets: ["latin", "cyrillic"], weight: ["400", "700"], preload: false });

interface InvitationTheme {
  eyebrow: string;
  background: string;
  bodyFont: string;
  /** Italic serif for dates, times and countdown numerals. */
  numeralFont: string;
  displayFontClass: string;
  displayFontSize: number;
  /** Roughly how wide one letter of the display face is, in em (namesFontSize). */
  displayGlyphEm: number;
  textColor: string;
  mutedColor: string;
  /** Hairlines, the photo arch and the programme rule. */
  lineColor: string;
  cardBg: string;
  /** Answer buttons on the RSVP card (white text on it). */
  rsvpAccent: string;
  /** Drawn at both top corners; the right one is mirrored with `flip`. */
  topMotif?: (props: { color: string; flip?: boolean }) => React.ReactNode;
  /** One ornament in the middle instead of two corners. */
  topMotifCentered?: boolean;
  bottomMotif?: (props: { color: string }) => React.ReactNode;
  watercolorWash?: boolean;
  bottomStripe?: string;
}

const THEMES: Record<string, InvitationTheme> = {
  "romantic-floral": {
    eyebrow: "Со љубов Ве покануваме",
    background: "linear-gradient(180deg, #FBF1EF 0%, #F5DEDA 100%)",
    bodyFont: cormorant.style.fontFamily,
    numeralFont: playfair.style.fontFamily,
    displayFontClass: marckScript.className,
    displayFontSize: 54,
    displayGlyphEm: 0.56,
    textColor: "#7A3B42",
    mutedColor: "#8E545B",
    lineColor: "#D9A5AB",
    cardBg: "#FFFFFF",
    rsvpAccent: "#7A3B42",
    topMotif: ({ color, flip }) => <FloralCorner color={color} flip={flip} />,
    bottomMotif: ({ color }) => <FloralHeart color={color} />,
  },
  // The house style for guest pages (MASTER §5): cream paper, antique gold.
  "elegant-gold": {
    eyebrow: "Со чест Ве покануваме",
    background: "#F5EFE4",
    bodyFont: cormorant.style.fontFamily,
    numeralFont: playfair.style.fontFamily,
    displayFontClass: `${playfair.className} italic`,
    displayFontSize: 48,
    displayGlyphEm: 0.6,
    textColor: "#3A2E1F",
    mutedColor: "#6E5E45",
    lineColor: "#B8913A",
    cardBg: "#FFFBF3",
    rsvpAccent: "#8C6A22",
    topMotif: ({ color, flip }) => <GoldFrameCorner color={color} flip={flip} />,
  },
  "classic-minimal": {
    eyebrow: "Ве покануваме",
    background: "#FAFAF9",
    bodyFont: ebGaramond.style.fontFamily,
    numeralFont: ebGaramond.style.fontFamily,
    displayFontClass: ebGaramond.className,
    displayFontSize: 40,
    displayGlyphEm: 0.52,
    textColor: "#2C2C2C",
    mutedColor: "#5E5E5E",
    lineColor: "#BDBDBD",
    cardBg: "#FFFFFF",
    rsvpAccent: "#2C2C2C",
    topMotif: ({ color }) => <MinimalRule color={color} />,
    topMotifCentered: true,
    bottomMotif: ({ color }) => <MinimalRule color={color} />,
  },
  "modern-watercolor": {
    eyebrow: "Ве покануваме",
    background: "linear-gradient(180deg, #F4F9FD 0%, #E7F1FA 100%)",
    bodyFont: manrope.style.fontFamily,
    numeralFont: playfair.style.fontFamily,
    displayFontClass: manrope.className,
    displayFontSize: 40,
    displayGlyphEm: 0.6,
    textColor: "#2F5578",
    mutedColor: "#4F7397",
    lineColor: "#9FBFDD",
    cardBg: "#FFFFFF",
    rsvpAccent: "#2F5578",
    watercolorWash: true,
  },
  rustic: {
    eyebrow: "Ве покануваме со радост",
    background: "linear-gradient(180deg, #EFE2CB 0%, #E3D0AC 100%)",
    bodyFont: ebGaramond.style.fontFamily,
    numeralFont: ebGaramond.style.fontFamily,
    displayFontClass: amaticSc.className,
    displayFontSize: 68,
    displayGlyphEm: 0.36,
    textColor: "#5C3E20",
    mutedColor: "#6E4E2F",
    lineColor: "#A07A52",
    cardBg: "#FBF4E6",
    rsvpAccent: "#5C3E20",
    topMotif: ({ color, flip }) => <RusticSprig color={color} flip={flip} />,
    // Two sprigs meeting in the middle.
    bottomMotif: ({ color }) => (
      <span style={{ display: "inline-flex" }}>
        <span style={{ marginRight: -26 }}>
          <RusticSprig color={color} />
        </span>
        <RusticSprig color={color} flip />
      </span>
    ),
  },
  "royal-green": {
    eyebrow: "Со голема радост Ве покануваме",
    background: "linear-gradient(180deg, #4F5D3A 0%, #3E4A2C 100%)",
    bodyFont: cormorant.style.fontFamily,
    numeralFont: playfair.style.fontFamily,
    displayFontClass: marckScript.className,
    displayFontSize: 58,
    displayGlyphEm: 0.56,
    textColor: "#F3EEDF",
    mutedColor: "#E4DDC8",
    lineColor: "#C9BC94",
    cardBg: "#F3EEDF",
    rsvpAccent: "#4F5D3A",
    topMotif: ({ color, flip }) => <FloralCorner color={color} flip={flip} />,
    bottomMotif: ({ color }) => <SwanHeart color={color} />,
    bottomStripe: "#F3EEDF",
  },
};

/**
 * Size for the couple's names: the theme's own size, shrunk until the longest
 * word (a hyphen is a place to break) fits on one line of the 480px column.
 * Without it a long surname is cut mid-word or runs into the screen edge.
 */
function namesFontSize(names: string, theme: InvitationTheme, unit: "vw" | "cqw"): string {
  const words = names.split(/\s+/).flatMap((word) => word.split(/(?<=-)/));
  const longest = Math.max(1, ...words.map((word) => [...word].length));
  const fits = `calc(min(100${unit} - ${unit === "cqw" ? "0px" : "40px"}, 480px) / ${(longest * theme.displayGlyphEm).toFixed(2)})`;
  return `max(20px, min(clamp(34px, 11${unit}, ${theme.displayFontSize}px), ${fits}))`;
}

// The faces a couple may pick (lib/couple/invitation-style.ts) as classes of
// the fonts loaded above. Same ids, so the editor and the public page agree.
export const INVITATION_FONT_CLASSES: Record<string, string> = {
  script: marckScript.className,
  serif: `${playfair.className} italic`,
  classic: ebGaramond.className,
  modern: manrope.className,
  hand: amaticSc.className,
};

/**
 * The template with the couple's own font and palette laid over it. Either
 * choice being null (or an id that no longer exists) leaves the template's
 * own, so older invitations look as they always did.
 */
function resolveTheme(templateId: string, fontId: string | null | undefined, paletteId: string | null | undefined): InvitationTheme {
  const base = THEMES[templateId] ?? THEMES["romantic-floral"];
  const font = getInvitationFont(fontId);
  const palette = getInvitationPalette(paletteId);
  return {
    ...base,
    ...(font
      ? { displayFontClass: INVITATION_FONT_CLASSES[font.id], displayFontSize: font.displayFontSize, displayGlyphEm: font.displayGlyphEm }
      : {}),
    ...(palette
      ? {
          background: palette.background,
          textColor: palette.textColor,
          mutedColor: palette.mutedColor,
          lineColor: palette.lineColor,
          cardBg: palette.cardBg,
          rsvpAccent: palette.rsvpAccent,
          // The template's closing stripe (royal) takes the card's colour, as it does in its own palette.
          bottomStripe: base.bottomStripe ? palette.cardBg : undefined,
        }
      : {}),
  };
}

/** "12.06.2027" */
function numericDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function Section({ id, title, theme, children }: { id: string; title: string; theme: InvitationTheme; children: React.ReactNode }) {
  const headingId = `${id}-title`;
  return (
    <section id={id} aria-labelledby={headingId} style={{ margin: "36px 0 0", textAlign: "center", scrollMarginTop: 64 }}>
      <h2 id={headingId} className={theme.displayFontClass} style={{ color: theme.textColor, fontSize: 30, fontWeight: 400, margin: "0 0 14px" }}>
        {title}
      </h2>
      {children}
    </section>
  );
}

export function FullInvitation({
  slug,
  invitation: full,
  photoUrl,
  invitee = null,
  guestToken,
  mySeat,
  greeting = null,
  rsvp = null,
  albumPath = null,
  preview = false,
}: {
  slug: string;
  invitation: PublicInvitation;
  photoUrl: string | null;
  /** The guest behind a personal link (A1); null on the shared link. */
  invitee?: Invitee | null;
  guestToken?: string;
  /** A15: the personal-link guest's table (seat null: seating not ready). */
  mySeat?: { found: boolean; seat: SeatView | null };
  /** 0151: the greeting offered after the RSVP; null when greetings are off. */
  greeting?: InvitationGreetingState | null;
  /** 0180: whether guests can answer, the deadline, a moved date, and whether this guest should confirm again. */
  rsvp?: { phase: InvitationPhase; deadline: string; postponedTo: string | null; reconfirm: boolean } | null;
  /** "/e/<token>" of the event's photo album; null when the package has none. */
  albumPath?: string | null;
  /**
   * The couple's live preview: the same page, but inert (nothing in it can be
   * pressed or sent), sized by its own box rather than the window, and not a
   * second <main> landmark.
   */
  preview?: boolean;
}) {
  // The guest's answer as it is now on this page: the seat section follows
  // a change made in the form below without a reload.
  const [answer, setAnswer] = useState(invitee?.rsvpStatus ?? null);
  const cancelled = rsvp?.phase === "cancelled";
  // A cancelled event has nothing left to invite to: no programme, menu or message.
  const invitation = cancelled ? { ...full, agenda: [], menus: [], message: null } : full;
  const theme = resolveTheme(invitation.template_id, invitation.font_id, invitation.palette_id);
  const unit = preview ? "cqw" : "vw";
  // The hall's clock: a guest abroad counts down to the same moment.
  const targetMs = Date.parse(skopjeWallClockToUtcIso(invitation.event_date, invitation.start_time ?? "00:00:00"));
  const TopMotif = theme.topMotif;
  const BottomMotif = theme.bottomMotif;
  const startTime = invitation.start_time?.slice(0, 5) ?? null;
  const personal = Boolean(invitee && guestToken);
  const seating = invitation.seating_enabled !== false && !cancelled;
  const sections = [
    { id: "pokana", label: "Покана" },
    ...(personal && mySeat && seating ? [{ id: "moja-masa", label: "Мојата маса" }] : []),
    ...(invitation.agenda.length > 0 ? [{ id: "programa", label: "Програма" }] : []),
    { id: "potvrda", label: "Потврда" },
  ];
  const menuBlocks = invitation.menus.map((menu) => ({
    id: menu.id,
    name: menu.name,
    courses: COURSE_ORDER.map((course) => ({ course, dishes: menu.dishes.filter((d) => d.course === course) })).filter(
      (c) => c.dishes.length > 0,
    ),
  }));

  const Root = preview ? "div" : "main";
  // One h1 per page: the guest's name on a personal link, else the couple's names.
  const Names = invitee || preview ? "p" : "h1";
  const canAnswer = !preview && !personal && !answer && (rsvp?.phase ?? "open") === "open";
  return (
    <Root
      inert={preview || undefined}
      aria-hidden={preview || undefined}
      data-preview={preview ? "" : undefined}
      data-invitation-template={invitation.template_id}
      data-invitation-font={getInvitationFont(invitation.font_id)?.id ?? "template"}
      data-invitation-palette={getInvitationPalette(invitation.palette_id)?.id ?? "template"}
      style={{
        minHeight: preview ? undefined : "100dvh",
        ...(preview ? { containerType: "inline-size" as const } : {}),
        background: theme.background,
        fontFamily: theme.bodyFont,
        color: theme.textColor,
        position: "relative",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "36px 20px 0",
        // clip, not hidden: hidden makes this a scroll container and the sticky bars below never stick.
        overflow: "clip",
      }}
    >
      {theme.watercolorWash ? <WatercolorWash color={theme.textColor} /> : null}

      <div id="pokana" style={{ width: "100%", maxWidth: 480, textAlign: "center", position: "relative", zIndex: 1 }}>
        {cancelled ? (
          <p
            role="status"
            style={{ background: theme.cardBg, color: theme.rsvpAccent, border: `1.5px solid ${theme.rsvpAccent}`, borderRadius: 14, padding: "14px 16px", margin: "0 0 24px", fontSize: 22, fontWeight: 600 }}
          >
            {RSVP_EVENT_CANCELLED_MESSAGE}
          </p>
        ) : null}
        {personal && !cancelled ? (
          // A15: the guest's own page, one scroll with a way to jump to each part.
          <nav
            aria-label="Делови од поканата"
            style={{
              position: "sticky",
              top: 8,
              zIndex: 2,
              display: "flex",
              gap: 2,
              overflowX: "auto",
              whiteSpace: "nowrap",
              scrollbarWidth: "none",
              padding: 4,
              margin: "0 0 16px",
              borderRadius: 999,
              background: theme.cardBg,
              border: `1px solid ${theme.lineColor}`,
            }}
          >
            {sections.map((s) => (
              <a key={s.id} href={`#${s.id}`} style={{ flex: "1 0 auto", display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 40, padding: "6px 10px", fontSize: 14, color: theme.rsvpAccent, textDecoration: "none", borderRadius: 999 }}>
                {s.label}
              </a>
            ))}
          </nav>
        ) : null}
        {TopMotif ? (
          <div style={{ display: "flex", justifyContent: theme.topMotifCentered ? "center" : "space-between", alignItems: "flex-start", margin: theme.topMotifCentered ? "0 0 18px" : 0 }}>
            <TopMotif color={theme.lineColor} />
            {theme.topMotifCentered ? null : <TopMotif color={theme.lineColor} flip />}
          </div>
        ) : null}

        {photoUrl ? (
          // The arch: a doorway the couple stands in, the page's one flourish.
          <InvitationPhoto
            src={photoUrl}
            preload={!preview}
            style={{
              display: "block",
              width: `min(62${unit}, 220px)`,
              aspectRatio: "3 / 4",
              objectFit: "cover",
              borderRadius: "999px 999px 10px 10px",
              border: `1.5px solid ${theme.lineColor}`,
              padding: 5,
              margin: "4px auto 24px",
            }}
          />
        ) : null}

        {invitee ? (
          // The design's own line below ("Со чест Ве покануваме") is the greeting; no second one here.
          <h1 style={{ color: theme.textColor, fontSize: 21, fontWeight: 500, margin: "0 0 4px" }}>{invitee.fullName}</h1>
        ) : null}

        {cancelled ? null : <p style={{ color: theme.mutedColor, fontSize: 16, fontStyle: "italic", margin: 0 }}>{theme.eyebrow}</p>}

        <Names
          className={theme.displayFontClass}
          style={{ color: theme.textColor, fontWeight: 400, fontSize: namesFontSize(invitation.couple_names, theme, unit), margin: "10px 0 14px", lineHeight: 1.1, overflowWrap: "anywhere" }}
        >
          {invitation.couple_names}
        </Names>

        <p style={{ fontFamily: theme.numeralFont, fontStyle: "italic", fontSize: 30, margin: 0, color: theme.textColor, fontVariantNumeric: "lining-nums" }}>
          {numericDate(invitation.event_date)}
        </p>
        <p style={{ color: theme.mutedColor, fontSize: 17, margin: "4px 0 0" }}>
          {formatMkWeekday(invitation.event_date)}, {formatMkDate(invitation.event_date)}
          {startTime ? ` во ${startTime} часот` : ""}
        </p>
        {invitation.venue_logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- the venue's logo from public storage, any aspect ratio
          <img
            src={invitation.venue_logo_url}
            alt={invitation.venue_name}
            style={{ display: "block", maxWidth: 140, maxHeight: 64, objectFit: "contain", margin: "16px auto 0" }}
          />
        ) : null}
        <p style={{ color: theme.textColor, fontSize: 18, margin: "10px 0 0" }}>
          {invitation.venue_name}
          {invitation.room_names.length > 0 ? `, ${invitation.room_names.join(", ")}` : ""}
        </p>

        {invitation.message ? (
          <p style={{ color: theme.textColor, fontSize: 18, margin: "22px auto 0", lineHeight: 1.65, maxWidth: "34ch", whiteSpace: "pre-line" }}>
            {invitation.message}
          </p>
        ) : null}

        {BottomMotif ? (
          <div style={{ margin: "26px 0 0", display: "flex", justifyContent: "center" }}>
            <BottomMotif color={theme.lineColor} />
          </div>
        ) : null}

        {cancelled ? null : (
          <>
            <DayBanner eventDate={invitation.event_date} color={theme.textColor} fontFamily={theme.numeralFont} />
            <CountdownTimer targetMs={targetMs} color={theme.textColor} fontFamily={theme.numeralFont} unit={unit} />
          </>
        )}

        {personal && mySeat && seating ? (
          <Section id="moja-masa" title="Мојата маса" theme={theme}>
            {answer !== "declined" && mySeat.seat ? (
              <p style={{ margin: 0 }}>
                <SeatDisplay seat={mySeat.seat} color={theme.textColor} mutedColor={theme.mutedColor} />
              </p>
            ) : (
              <p style={{ fontSize: 20, margin: 0 }}>
                {answer === "declined"
                  ? "Одговоривте дека нема да присуствувате."
                  : "Распоредот на маси уште не е готов. Проверете повторно неколку дена пред настанот."}
              </p>
            )}
          </Section>
        ) : null}

        {!personal && seating ? (
          <Section id="kade-sedam" title="Каде седам?" theme={theme}>
            <SeatFinder slug={slug} color={theme.textColor} lineColor={theme.lineColor} />
          </Section>
        ) : null}

        {invitation.agenda.length > 0 ? (
          <Section id="programa" title="Програма" theme={theme}>
            <ol aria-label="Програма" style={{ listStyle: "none", margin: "0 auto", padding: 0, maxWidth: 340, textAlign: "left" }}>
              {invitation.agenda.map((item, i) => (
                <li
                  key={i}
                  style={{ display: "grid", gridTemplateColumns: "64px 1fr", gap: 14, padding: "0 0 14px", position: "relative" }}
                >
                  <span style={{ fontFamily: theme.numeralFont, fontStyle: "italic", fontSize: 19, textAlign: "right", color: theme.textColor }}>
                    {item.time ?? ""}
                  </span>
                  <span style={{ fontSize: 18, borderLeft: `1px solid ${theme.lineColor}`, paddingLeft: 14, lineHeight: 1.4 }}>
                    {item.title}
                    {item.location || item.address ? (
                      <span style={{ display: "block", fontSize: 15, color: theme.mutedColor, lineHeight: 1.35 }}>
                        {[item.location, item.address].filter(Boolean).join(", ")}
                        {mapsHref(item) ? (
                          <>
                            {" · "}
                            <a href={mapsHref(item)!} target="_blank" rel="noopener noreferrer" style={{ color: theme.textColor, textDecoration: "underline" }}>
                              Мапа
                            </a>
                          </>
                        ) : null}
                      </span>
                    ) : null}
                    {item.photo && item.id && !preview ? (
                      // eslint-disable-next-line @next/next/no-img-element -- private file behind a 307 to a short signed link
                      <img
                        src={`/api/invite/${slug}/agenda/${item.id}/photo${guestToken ? `?g=${encodeURIComponent(guestToken)}` : ""}`}
                        alt={item.title}
                        loading="lazy"
                        width={96}
                        height={96}
                        style={{ display: "block", marginTop: 8, width: 96, height: 96, objectFit: "cover", borderRadius: 8 }}
                      />
                    ) : null}
                  </span>
                </li>
              ))}
            </ol>
          </Section>
        ) : null}

        {menuBlocks.length > 0 ? (
          <section aria-label="Мени" style={{ margin: "36px 0 0" }}>
            <h2 className={theme.displayFontClass} style={{ color: theme.textColor, fontSize: 30, fontWeight: 400, margin: "0 0 14px" }}>
              Мени
            </h2>
            {menuBlocks.map((menu) => (
              <div key={menu.id} style={{ margin: "0 0 22px" }}>
                <h3 style={{ color: theme.textColor, fontSize: 21, fontWeight: 600, margin: "0 0 10px" }}>{menu.name}</h3>
                {menu.courses.map(({ course, dishes }) => (
                  <div key={course} style={{ margin: "0 0 14px" }}>
                    <h4 style={{ fontSize: 15, fontStyle: "italic", fontWeight: 500, color: theme.mutedColor, margin: "0 0 4px" }}>
                      {COURSE_LABELS[course]}
                    </h4>
                    <p style={{ fontSize: 18, margin: 0, lineHeight: 1.6 }}>
                      {dishes.map((d, i) => (
                        <span key={i} style={{ display: "block" }}>
                          {d.name}
                        </span>
                      ))}
                    </p>
                  </div>
                ))}
              </div>
            ))}
          </section>
        ) : null}

        {cancelled ? (
          <div style={{ height: 40 }} />
        ) : (
        <div
          id="potvrda"
          style={{
            scrollMarginTop: 64,
            background: theme.cardBg,
            borderRadius: 18,
            padding: "22px 20px 24px",
            margin: "36px 0 40px",
            textAlign: "left",
            border: `1px solid ${theme.lineColor}`,
          }}
        >
          <RsvpForm
            slug={slug}
            accentColor={theme.rsvpAccent}
            titleClassName={theme.displayFontClass}
            coupleNames={invitation.couple_names}
            venueName={invitation.venue_name}
            invitee={invitee}
            guestToken={guestToken}
            eventType={invitation.event_type}
            menus={invitation.menus.map(({ id, name }) => ({ id, name }))}
            greeting={greeting?.enabled ? greeting : null}
            phase={rsvp?.phase ?? "open"}
            deadline={rsvp?.deadline ?? null}
            postponedTo={rsvp?.postponedTo ?? null}
            reconfirm={rsvp?.reconfirm ?? false}
            onSaved={setAnswer}
          />
        </div>
        )}

        {albumPath && answer === "confirmed" && !cancelled ? (
          <AlbumQr albumPath={albumPath} color={theme.rsvpAccent} mutedColor={theme.rsvpAccent} lineColor={theme.lineColor} cardBg={theme.cardBg} />
        ) : null}
      </div>

      {canAnswer ? <StickyAnswer accent={theme.rsvpAccent} lineColor={theme.lineColor} /> : null}

      {preview ? null : (
        // COMP-001: guests are data subjects too. Inside the page, so it keeps the design's colours.
        <p style={{ textAlign: "center", fontSize: 14, padding: "0 0 24px", margin: "auto 0 0", position: "relative", zIndex: 1 }}>
          <Link href="/privacy" style={{ color: theme.mutedColor, textDecoration: "underline", textUnderlineOffset: 3, display: "inline-flex", alignItems: "center", minHeight: 44 }}>
            Политика за приватност
          </Link>
        </p>
      )}
      {theme.bottomStripe ? <div style={{ width: "100%", height: 28, background: theme.bottomStripe, opacity: 0.9, position: "relative", zIndex: 1 }} /> : null}
    </Root>
  );
}
