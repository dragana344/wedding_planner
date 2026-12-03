import { describe, it, expect } from "vitest";
import { addDaysToIso, localIsoDate } from "@/lib/date";

// Untangle batch 3: copies of lib/date.ts helpers in other files are replaced
// by the lib functions. These tests pin that the lib functions give exactly
// what each copy gave (the copies' bodies are quoted here as they were).

// lib/couple/event-hero.ts and lib/couple/notifications.ts
const addDaysHero = (isoDate: string, days: number) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const addDaysNotifications = (isoDate: string, days: number) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
// lib/media/retention.ts
const addDaysRetention = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// app/venue/page.tsx, ReservationWizard.tsx, WeekCalendarClient.tsx
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function everyDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysHero(d, 1)) out.push(d);
  return out;
}
const DAYS = everyDay("2026-01-01", "2028-12-31"); // month and year ends, 29 Feb 2028, both clock changes

describe("lib/date.ts gives what the copies gave", () => {
  it("addDaysToIso = each addDays copy, for every day of three years and steps -400..400", () => {
    for (const day of DAYS) {
      for (const n of [-400, -31, -15, -1, 0, 1, 5, 15, 29, 60, 366, 400]) {
        const want = addDaysToIso(day, n);
        expect(addDaysHero(day, n)).toBe(want);
        expect(addDaysNotifications(day, n)).toBe(want);
        expect(addDaysRetention(day, n)).toBe(want);
      }
    }
  });

  it("localIsoDate = isoOf, for local midnights, noons and late evenings of every day", () => {
    for (const day of DAYS) {
      const [y, m, d] = day.split("-").map(Number);
      for (const h of [0, 12, 23]) {
        const date = new Date(y, m - 1, d, h, 30);
        expect(localIsoDate(date)).toBe(isoOf(date));
      }
    }
  });
});

describe("the admin pages' date and time", () => {
  // The output of the three copies in app/admin/(panel): mk-MK, Skopje, 24 h.
  const copy = (iso: string) => new Date(iso).toLocaleString("mk-MK", { timeZone: "Europe/Skopje", hourCycle: "h23" });
  it("is the Skopje wall clock, across both clock changes and a year end", () => {
    expect(copy("2027-03-28T00:30:00Z")).toBe("28.3.2027 г., 01:30:00");
    expect(copy("2027-03-28T01:30:00Z")).toBe("28.3.2027 г., 03:30:00");
    expect(copy("2027-10-31T00:30:00Z")).toBe("31.10.2027 г., 02:30:00");
    expect(copy("2027-10-31T01:30:00Z")).toBe("31.10.2027 г., 02:30:00");
    expect(copy("2026-12-31T23:30:00Z")).toBe("1.1.2027 г., 00:30:00");
    expect(copy("2028-02-29T12:05:09Z")).toBe("29.2.2028 г., 13:05:09");
  });
});
