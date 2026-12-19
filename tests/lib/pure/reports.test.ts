import { describe, it, expect } from "vitest";
import { buildReport, owedFor, type ReportEvent } from "@/lib/venue/reports";

const rooms = [
  { id: "big", name: "Голема сала", seatTotal: 400 },
  { id: "small", name: "Мала сала", seatTotal: 100 },
];

function ev(id: string, date: string, extra: Partial<ReportEvent> = {}): ReportEvent {
  return {
    id, event_date: date, event_type: "wedding", status: "confirmed", room_ids: ["big"],
    total_price: 100_000, paid: 20_000, guests: 200, guests_source: "estimate", guests_estimated: 0, deleted: false,
    ...extra,
  };
}

describe("buildReport (decision 5)", () => {
  const events = [
    ev("a", "2026-12-20"),
    ev("b", "2027-01-05", { event_type: "birthday", guests: 50, total_price: 30_000, paid: 0, room_ids: ["small"], guests_source: "confirmed" }),
    // In both halls: counted once in the totals, under each hall below.
    ev("c", "2027-01-18", { room_ids: ["big", "small"], guests: 450, guests_source: "numbers", guests_estimated: 30 }),
    // Cancelled, the venue kept 10.000 of the deposit: no contract, paid only.
    ev("d", "2027-01-25", { status: "cancelled", total_price: 80_000, paid: 10_000 }),
    ev("out", "2027-03-01"),
  ];
  const report = buildReport(events, rooms, { from: "2026-12-01", to: "2027-01-31" });

  it("totals: contracted from live events, paid with kept deposits, owed never below zero; each event once", () => {
    expect(report.totals).toEqual({
      events: 3,
      guests: 700,
      guestsEstimated: 30,
      guestSources: { numbers: 1, confirmed: 1, estimate: 1 },
      deleted: 0,
      contracted: 230_000,
      paid: 50_000,
      owed: 80_000 + 30_000 + 80_000,
    });
  });

  it("shows cancelled events apart, with the deposits kept", () => {
    expect(report.cancelled).toEqual({ count: 1, keptDeposits: 10_000 });
    expect(report.byStatus).toEqual(expect.arrayContaining([{ status: "cancelled", count: 1 }, { status: "confirmed", count: 3 }]));
  });

  it("groups by month across the new year, in order", () => {
    expect(report.byMonth.map((m) => m.month)).toEqual(["2026-12", "2027-01"]);
    expect(report.byMonth[1]).toEqual({ month: "2027-01", events: 2, guests: 500, contracted: 130_000, paid: 30_000, owed: 110_000 });
  });

  it("counts types without the cancelled events, so they add up to the total (T1.3)", () => {
    expect(report.byType).toEqual([{ type: "wedding", count: 2 }, { type: "birthday", count: 1 }]);
  });

  it("lists an event in two halls under each one (so the hall rows add up to more than the total)", () => {
    const big = report.byRoom.find((r) => r.roomId === "big")!;
    const small = report.byRoom.find((r) => r.roomId === "small")!;
    expect(big).toMatchObject({ roomName: "Голема сала", events: 2, seatCapacity: 400 });
    expect(small).toMatchObject({ events: 2, seatCapacity: 100 });
    expect(big.events + small.events).toBeGreaterThan(report.totals.events);
    // big: a 200/400, c 450/500 (both halls); d cancelled is left out.
    expect(big.avgFill).toBeCloseTo((0.5 + 0.9) / 2);
    expect(small.avgFill).toBeCloseTo((0.5 + 0.9) / 2);
  });

  it("never owes a negative amount when the venue was paid more than the contract", () => {
    expect(owedFor({ total_price: 50_000, paid: 60_000 })).toBe(0);
    const over = buildReport([ev("x", "2027-01-01", { total_price: 50_000, paid: 60_000 }), ev("y", "2027-01-02", { paid: 0 })], rooms, {});
    expect(over.totals).toMatchObject({ contracted: 150_000, paid: 60_000, owed: 100_000 });
  });

  it("keeps deleted events in the history and says how many", () => {
    const withDeleted = buildReport([ev("a", "2027-01-01"), ev("gone", "2027-01-02", { deleted: true, status: "completed", paid: 100_000 })], rooms, {});
    expect(withDeleted.totals).toMatchObject({ events: 2, deleted: 1, contracted: 200_000, paid: 120_000, owed: 80_000 });
  });

  it("uses the final guest number, the estimated part of sent numbers counted apart", () => {
    const r = buildReport(
      [
        ev("n", "2027-01-01", { guests: 120, guests_source: "numbers", guests_estimated: 20 }),
        ev("e", "2027-01-02", { guests: 80, guests_source: "estimate" }),
        ev("none", "2027-01-03", { guests: null, guests_source: null }),
      ],
      rooms,
      {},
    );
    expect(r.totals).toMatchObject({ guests: 200, guestsEstimated: 20, guestSources: { numbers: 1, confirmed: 0, estimate: 1 } });
  });

  it("filters by hall", () => {
    const small = buildReport(events, rooms, { from: "2026-12-01", to: "2027-01-31", roomId: "small" });
    expect(small.totals.events).toBe(2);
    expect(small.byRoom.map((r) => r.roomId)).toEqual(["small"]);
  });

  it("returns zeros for no events", () => {
    const empty = buildReport([], rooms, { from: "2027-01-01", to: "2027-12-31" });
    expect(empty.totals).toMatchObject({ events: 0, guests: 0, contracted: 0, paid: 0, owed: 0 });
    expect(empty.cancelled).toEqual({ count: 0, keptDeposits: 0 });
    expect(empty.byMonth).toEqual([]);
    expect(empty.byRoom.every((r) => r.events === 0 && r.avgFill === null)).toBe(true);
  });

  it("with no from/to at all, includes every event regardless of date (the default, unfiltered view)", () => {
    const all = buildReport(events, rooms, {});
    expect(all.totals.events).toBe(4);
    expect(all.byMonth.map((m) => m.month)).toEqual(["2026-12", "2027-01", "2027-03"]);
  });

  it("an open-ended 'from' with no 'to' only bounds the lower end", () => {
    const fromOnly = buildReport(events, rooms, { from: "2027-01-01" });
    expect(fromOnly.totals.events + fromOnly.cancelled.count).toBe(4);
  });
});
