import { describe, it, expect } from "vitest";
import { diffSnapshots, formatAuditChanges } from "@/lib/venue/audit-changes";
import { normalizeStaffName, readStaffName, encodeStaffName, STAFF_NAME_HEADER } from "@/lib/venue/staff-name";

// Decision 6: what an audit row says changed, and the staff member's name.

describe("diffSnapshots", () => {
  it("keeps only the changed fields, before → after", () => {
    const changes = diffSnapshots(
      { event_date: "2027-06-12", start_time: "18:00:00", rooms: ["Голема"], status: "confirmed", guest_count_estimate: 120 },
      { event_date: "2027-06-19", start_time: "18:00:00", rooms: ["Тераса"], status: "confirmed", guest_count_estimate: 120 },
    );
    expect(changes).toEqual([
      { field: "event_date", before: "2027-06-12", after: "2027-06-19" },
      { field: "rooms", before: ["Голема"], after: ["Тераса"] },
    ]);
  });

  it("never keeps names or contact values - only that they changed", () => {
    const changes = diffSnapshots(
      { couple_names: "Ана & Марко", contact: "ana@x.mk\u0000\u0000070111", event_type_label: "Прослава на Ана" },
      { couple_names: "Ана & Петар", contact: "ana@y.mk\u0000\u0000070111", event_type_label: "Друго" },
    );
    expect(changes).toEqual([
      { field: "couple_names", changed: true },
      { field: "contact", changed: true },
      { field: "event_type_label", changed: true },
    ]);
    const text = JSON.stringify(changes);
    for (const secret of ["Ана", "Марко", "Петар", "ana@", "070111"]) expect(text).not.toContain(secret);
  });

  it("treats lists as sets, skips fields left out, and keeps long lists short enough for the row", () => {
    expect(diffSnapshots({ rooms: ["A", "B"] }, { rooms: ["B", "A"] })).toEqual([]);
    expect(diffSnapshots({ status: "confirmed", total_price: 1 }, { total_price: 1 })).toEqual([]);
    const long = Array.from({ length: 200 }, (_, i) => `Мени број ${i} со долго име`);
    const huge = diffSnapshots({ menus: [], rooms: [] }, { menus: long, rooms: long.map((m) => m + "!") });
    expect(huge.map((c) => (c.after as string[]).length)).toEqual([8, 8]);
    expect(JSON.stringify(huge).length).toBeLessThan(3000);
  });
});

describe("formatAuditChanges", () => {
  it("reads as one line with dd.mm.yyyy dates, hh:mm times, labels and money", () => {
    expect(
      formatAuditChanges([
        { field: "event_date", before: "2027-06-12", after: "2027-06-19" },
        { field: "rooms", before: ["Голема"], after: ["Тераса"] },
      ]),
    ).toBe("Датум: 12.06.2027 → 19.06.2027 · Сала: Голема → Тераса");
    expect(
      formatAuditChanges([
        { field: "start_time", before: "18:00:00", after: "19:30:00" },
        { field: "status", before: "confirmed", after: "cancelled" },
        { field: "event_type", before: "wedding", after: "birthday" },
        { field: "amount_paid", before: null, after: 120000 },
        { field: "tables", before: ["1", "2"], after: ["3"] },
        { field: "reservation_status", before: "reserved", after: "seated" },
        { field: "seating_self_edit_enabled", before: null, after: false },
      ]),
    ).toBe(
      "Почеток: 18:00 → 19:30 · Статус: Потврден → Откажан · Вид: Свадба → Роденден · Платено вкупно: - → 120.000\u00a0ден · Маси: 1, 2 → 3 · Статус: Резервирано → Присутни гости · Парот го уредува седењето: по локалот → Исклучено",
    );
  });

  it("says 'контакт променет' for the contact and nothing for junk", () => {
    expect(formatAuditChanges([{ field: "contact", changed: true }, { field: "couple_names", changed: true }])).toBe("контакт променет · имиња променети");
    expect(formatAuditChanges(undefined)).toBeNull();
    expect(formatAuditChanges([])).toBeNull();
    expect(formatAuditChanges([{ nope: 1 }])).toBeNull();
  });
});

describe("staff name", () => {
  it("is trimmed, inner spaces collapsed, 1–40 characters", () => {
    expect(normalizeStaffName("  Марко   Петров ")).toBe("Марко Петров");
    expect(normalizeStaffName("   ")).toBeNull();
    expect(normalizeStaffName("а".repeat(40))).toHaveLength(40);
    expect(normalizeStaffName("а".repeat(41))).toBeNull();
    expect(normalizeStaffName(undefined)).toBeNull();
  });

  it("travels URI-encoded in its header (Cyrillic is not a valid header value)", () => {
    const ok = new Request("http://x", { headers: { [STAFF_NAME_HEADER]: encodeStaffName("Марко") } });
    expect(readStaffName(ok)).toBe("Марко");
    expect(readStaffName(new Request("http://x"))).toBeNull();
    expect(readStaffName(new Request("http://x", { headers: { [STAFF_NAME_HEADER]: "%E0%A4%A" } }))).toBeNull();
  });
});
