// @vitest-environment node
//
// Pure helpers behind the admin's venue tools: dates, sizes, the e-mail
// domain an audit row keeps, the inspect tab parser and the storage summary.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/admin/guard", () => ({ requireAdmin: vi.fn() }));

import { dmy, emailDomain, formatStorage } from "@/lib/admin/inspect-format";
import { parseInspectSection } from "@/lib/admin/inspect";
import { summarizeStorage } from "@/lib/admin/storage";

describe("admin tool helpers", () => {
  it("formats dates as dd.mm.yyyy", () => {
    expect(dmy("2026-12-01")).toBe("01.12.2026");
    expect(dmy("2026-03-09T22:10:00Z")).toBe("09.03.2026");
    expect(dmy("бесмислица")).toBe("бесмислица");
  });

  it("formats storage sizes", () => {
    expect(formatStorage(0)).toBe("0 MB");
    expect(formatStorage(25_000)).toBe("< 1 MB");
    expect(formatStorage(850 * 1024 ** 2)).toBe("850 MB");
    expect(formatStorage(13.24 * 1024 ** 3)).toBe("13,2 GB");
  });

  it("keeps only the domain of an address", () => {
    expect(emailDomain("Petar@Gmail.com")).toBe("gmail.com");
    expect(emailDomain("")).toBeNull();
    expect(emailDomain(null)).toBeNull();
    expect(emailDomain("no-at-sign")).toBeNull();
  });

  it("falls back to the overview for an unknown tab", () => {
    expect(parseInspectSection("events")).toBe("events");
    expect(parseInspectSection(undefined)).toBe("overview");
    expect(parseInspectSection("guests")).toBe("overview");
  });

  it("sums storage per kind and ranks the heaviest events", () => {
    const row = (id: string, date: string, bytes: Partial<Record<string, number>>) => ({
      event_id: id, event_date: date, couple_names: `Пар ${id}`,
      photo_bytes: 0, photo_count: 0, video_bytes: 0, video_count: 0, greeting_bytes: 0, greeting_count: 0, invitation_bytes: 0, invitation_count: 0,
      ...bytes,
    });
    const s = summarizeStorage(
      [
        row("e1", "2026-05-01", { photo_bytes: 100, photo_count: 2, invitation_bytes: 5, invitation_count: 1 }),
        row("e2", "2026-06-01", { video_bytes: 500, video_count: 1, greeting_bytes: 50, greeting_count: 1 }),
        row("e3", "2026-07-01", {}),
        row("e4", "2026-08-01", { photo_bytes: 10, photo_count: 1 }),
      ],
      2
    );
    expect(s.totalBytes).toBe(665);
    expect(s.photos).toEqual({ bytes: 110, count: 3 });
    expect(s.videos).toEqual({ bytes: 500, count: 1 });
    expect(s.greetings).toEqual({ bytes: 50, count: 1 });
    expect(s.invitations).toEqual({ bytes: 5, count: 1 });
    expect(s.eventsWithFiles).toBe(3);
    expect(s.topEvents.map((e) => [e.eventId, e.bytes, e.files])).toEqual([["e2", 550, 2], ["e1", 105, 3]]);
    expect(s.venue).toEqual({ logo: { bytes: 0, count: 0 }, showcase: { bytes: 0, count: 0 }, menu: { bytes: 0, count: 0 }, pending: { bytes: 0, count: 0 } });
  });

  // 0208: the venue's own files are added to the total, per kind, outside the events.
  it("adds the venue's own files to the total, each kind apart", () => {
    const s = summarizeStorage([], 10, [
      { kind: "logo", bytes: "40", files: "1" },
      { kind: "menu", bytes: 300, files: 3 },
      { kind: "pending", bytes: 7, files: 2 },
    ]);
    expect(s.venue).toEqual({ logo: { bytes: 40, count: 1 }, showcase: { bytes: 0, count: 0 }, menu: { bytes: 300, count: 3 }, pending: { bytes: 7, count: 2 } });
    expect(s.totalBytes).toBe(347);
    expect(s.topEvents).toEqual([]);
  });
});
