// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

// The venue must never get at the couple's video greetings or the guests'
// album. Those tables and the event-media bucket are service-role only (see
// tests/supabase/rls_guard.test.ts and venue_media_isolation.test.ts), and
// this guard keeps venue code from even reaching for them with the service
// role: no mention of the tables or buckets, and no import of the media
// modules. The one exception is lib/venue/photo-upload.ts, which uses
// lib/media/storage for the venue's own showcase bucket.

const ROOT = path.resolve(__dirname, "../..");
const VENUE_DIRS = ["app/venue", "app/api/venue", "components/venue", "lib/venue"];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  { name: "greetings / album tables", pattern: /event_greetings|event_photos|event_albums/ },
  { name: "the event-media bucket", pattern: /["'`]event-media["'`]|MEDIA_BUCKET|PHOTO_UPLOAD_BUCKET|event-media-uploads/ },
  // Any import style (static, dynamic, relative) of anything under lib/media except storage.
  { name: "a media module (other than storage)", pattern: /lib\/media\/(?!storage["'`])|["']\.{1,2}\/media\/(?!storage["'`])|from\s+["']\.\/(greetings|photos|album|videos|zip)["']/ },
  { name: "reading files from storage", pattern: /openObjectStream|readObjectHead|sweepStalePendingMedia/ },
  { name: "the keepsake or greetings helpers", pattern: /lib\/couple\/keepsake|lib\/couple\/guest-greetings|api\/couple\/(greetings|album|download)/ },
];

describe("venue code stays away from greetings and the album", () => {
  const all = VENUE_DIRS.flatMap((d) => files(path.join(ROOT, d)));

  it("scans the venue code", () => {
    expect(all.length).toBeGreaterThan(50);
  });

  for (const { name, pattern } of FORBIDDEN) {
    it(`never references ${name}`, () => {
      const hits = all.filter((f) => pattern.test(readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
      // photo-upload.ts uses removeObject/readObjectHead on the venue's own showcase upload.
      expect(hits.filter((h) => !(name === "reading files from storage" && h === "lib/venue/photo-upload.ts"))).toEqual([]);
    });
  }

  it("lets only the showcase upload use lib/media/storage", () => {
    const hits = all.filter((f) => /lib\/media\/storage/.test(readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
    expect(hits).toEqual(["lib/venue/photo-upload.ts"]);
  });
});

// The restaurant (venue staff) gets no guest list by name (0210): only seats,
// menus and nameless totals. This guard keeps venue code from reaching for the
// guest tables, the answers, the name-bearing functions or the name columns.
// Each allowlist entry says why that file legitimately mentions the term.
describe("venue code never reads guests by name", () => {
  const all = VENUE_DIRS.flatMap((d) => files(path.join(ROOT, d)));
  const rel = (f: string) => path.relative(ROOT, f);

  const GUEST_READS: { name: string; pattern: RegExp; allow: Record<string, string> }[] = [
    {
      name: "event_guests",
      pattern: /\bevent_guests\b/,
      allow: {
        // Counts only (party sizes, no names): the manager's per-guest price total.
        "lib/venue/event-reads.ts": "confirmed party sizes and no-meal counts for the manager's price total, no names",
        // A count only (T1.3): may the wrongly typed, already past date of a new event still be corrected?
        "lib/venue/event-update.ts": "how many guests answered, head-only count, no names",
        // Counts only: how many guests chose each menu; ids never leave the route.
        "app/api/venue/events/[eventId]/menu-usage/route.ts": "per-menu guest counts, no names",
      },
    },
    {
      name: "event_guest_menu_counts",
      pattern: /event_guest_menu_counts/,
      allow: { "app/api/venue/events/[eventId]/menu-usage/route.ts": "per-menu guest counts, no names" },
    },
    {
      name: "event_rsvp_answers",
      pattern: /event_rsvp_answers/,
      allow: { "lib/venue/event-update.ts": "whether any answer came in, head-only count, no names (T1.3)" },
    },
    // The restaurant's own bookers (reservations.guest_name) are not wedding guests; the one other
    // file is the server-side undo snapshot (service role, never returned to staff).
    {
      name: "guest_name",
      pattern: /guest_name/,
      allow: {
        "components/venue/dashboard/ReservationWizard.tsx": "the restaurant booker of a reservation",
        "components/venue/dashboard/ReservationsClient.tsx": "the restaurant booker of a reservation",
        "components/venue/dashboard/DashboardClient.tsx": "the restaurant booker of a reservation",
        "lib/venue/reservations.ts": "the restaurant booker of a reservation",
        "lib/venue/venue-search.ts": "reservation search hits",
        "lib/venue/floorplan-history.ts": "undo snapshot, read and written with the service role inside the manager-only seating route",
      },
    },
    {
      name: "full_name",
      pattern: /full_name/,
      allow: {
        "components/venue/dashboard/EventOrganizersPanel.tsx": "the couple's organizer accounts (0217), not guests: the venue resets or removes their login",
        "lib/venue/event-wizard.ts": "the first/second organizer typed in the new-event wizard (0220), not guests",
        "lib/venue/event-types.ts": "the organizers created together with a new event (0220), not guests",
        "lib/venue/events-client.ts": "type of the organizer rows the venue's organizer panel lists (not guests)",
      },
    },
    { name: "the name-bearing seat flags function", pattern: /event_seat_guest_flags/, allow: {} },
    { name: "the guest CSV export", pattern: /lib\/seating\/csv|seatingCsv/, allow: {} },
    { name: "the couple's named allergy notes", pattern: /allergy_notes|allergiesByTable|KitchenAllergy\b/, allow: {} },
    { name: "the couple's seat-name snapshots", pattern: /seating_history/, allow: {} },
  ];

  for (const { name, pattern, allow } of GUEST_READS) {
    it(`never references ${name} (outside the documented allowlist)`, () => {
      const hits = all.filter((f) => pattern.test(readFileSync(f, "utf8"))).map(rel);
      expect(hits.filter((h) => !(h in allow))).toEqual([]);
    });
  }

  it("keeps every allowlist entry honest: the file still exists and still uses the term", () => {
    for (const { pattern, allow } of GUEST_READS) {
      for (const file of Object.keys(allow)) {
        expect(readFileSync(path.join(ROOT, file), "utf8")).toMatch(pattern);
      }
    }
  });

  it("reads staff's events.layout_history only through the service-role seating route's store", () => {
    const hits = all.filter((f) => /from\("events"\)\s*\.select\("layout_history"\)/.test(readFileSync(f, "utf8"))).map(rel);
    expect(hits).toEqual(["lib/venue/floorplan-history.ts"]);
    // ...and the browser-side staff actions never build that store.
    expect(readFileSync(path.join(ROOT, "lib/venue/seating-client.ts"), "utf8")).not.toMatch(/staffHistoryStore|\blayout_history\b/);
  });

  it("lists the kitchen's seats and the sheet from the nameless function only", () => {
    const rpcs = all.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\.rpc\(\s*["'`]([a-z_]+)["'`]/g)].map((m) => m[1]));
    expect(rpcs).toContain("event_kitchen_seats");
    for (const bad of ["event_seat_guest_flags", "event_guest_list", "event_guests_for_staff"]) expect(rpcs).not.toContain(bad);
  });

  it("the kitchen modules import nothing that carries guest identities", () => {
    for (const f of ["lib/venue/kitchen-tables.ts", "lib/venue/kitchen-sheet.ts", "lib/venue/kitchen-tables-pdf.tsx", "lib/kitchen-tables.ts"]) {
      const text = readFileSync(path.join(ROOT, f), "utf8");
      expect(text).not.toMatch(/lib\/couple\/|lib\/media\/|service-role/);
    }
  });
});
