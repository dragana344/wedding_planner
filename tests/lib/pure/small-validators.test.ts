import { describe, it, expect } from "vitest";
import { formatMkDate, formatVenueDateTime } from "@/lib/date";
import { formatDen, formatDenExact } from "@/lib/money";
import { formatPrice, formatPricePerGuest } from "@/lib/venue/menu-display";
import { DEPOSIT_OVER_TOTAL_ERROR, PAID_BELOW_DEPOSIT_ERROR, depositExceedsTotal, paidBelowDeposit } from "@/lib/venue/event-finance";
import { isPhoneNumber } from "@/lib/venue/venue-profile";

describe("formatMkDate", () => {
  it("writes an ISO date the way people read it", () => {
    expect(formatMkDate("2026-11-14")).toBe("14 ноември 2026");
    expect(formatMkDate("2027-01-05T10:00:00Z")).toBe("5 јануари 2027");
  });
  it("leaves anything else untouched", () => {
    expect(formatMkDate("наскоро")).toBe("наскоро");
    expect(formatMkDate("2026-13-01")).toBe("2026-13-01");
  });
});

describe("depositExceedsTotal", () => {
  it("flags a deposit above the agreed price", () => {
    expect(depositExceedsTotal("120000", "200000")).toBe(true);
  });
  it("accepts a smaller or equal deposit, and blank fields", () => {
    expect(depositExceedsTotal("120000", "120000")).toBe(false);
    expect(depositExceedsTotal("120000", "20000")).toBe(false);
    expect(depositExceedsTotal("", "20000")).toBe(false);
    expect(depositExceedsTotal("120000", "")).toBe(false);
  });
});

describe("paidBelowDeposit", () => {
  it("flags a total paid below the deposit", () => {
    expect(paidBelowDeposit("10000", "20000")).toBe(true);
  });
  it("accepts a total paid equal to or above the deposit, and blank fields", () => {
    expect(paidBelowDeposit("20000", "20000")).toBe(false);
    expect(paidBelowDeposit("50000", "20000")).toBe(false);
    expect(paidBelowDeposit("", "20000")).toBe(false);
    expect(paidBelowDeposit("10000", "")).toBe(false);
  });
});

describe("event finance messages", () => {
  it("keep the exact wording the venue sees", () => {
    expect(DEPOSIT_OVER_TOTAL_ERROR).toBe("Капарот не може да биде поголем од вкупната цена.");
    expect(PAID_BELOW_DEPOSIT_ERROR).toBe("Платеното вкупно не може да биде помало од капарот.");
  });
});

describe("isPhoneNumber", () => {
  it("accepts the usual ways a number is written", () => {
    for (const ok of ["070123456", "+389 70 123 456", "(02) 3123-456", "02/3123456"]) expect(isPhoneNumber(ok), ok).toBe(true);
  });
  it("refuses text and numbers that are too short", () => {
    for (const bad of ["abc-not-a-phone", "12345", "+", "070 123 456 ext. 5"]) expect(isPhoneNumber(bad), bad).toBe(false);
  });
});

describe("formatVenueDateTime", () => {
  it("prints the instant in Skopje time, the same on every runtime", () => {
    expect(formatVenueDateTime("2026-10-05T11:40:00Z")).toBe("5.10.2026");
    expect(formatVenueDateTime("2026-10-05T11:40:00Z", { time: true })).toBe("5.10.2026 13:40");
    expect(formatVenueDateTime("2026-12-31T23:30:00Z", { year: false, time: true })).toBe("1.1 00:30");
  });
  it("leaves an invalid value untouched", () => {
    expect(formatVenueDateTime("наскоро")).toBe("наскоро");
  });
});

describe("formatDen", () => {
  // The space is one that never breaks: on a phone "650" stood at the end of a line and "ден" under it.
  it("groups thousands with dots and names the currency, on one line", () => {
    expect(formatDen(120000)).toBe("120.000\u00a0ден");
    expect(formatDen(950)).toBe("950\u00a0ден");
    expect(formatDen(1234567.4)).toBe("1.234.567\u00a0ден");
    expect(formatDen(-80000)).toBe("-80.000\u00a0ден");
    expect(formatDen(0)).toBe("0\u00a0ден");
    expect(formatDenExact(4500.5)).toBe("4.500,50\u00a0ден");
    expect(formatDenExact(-4500.5)).toBe("-4.500,50\u00a0ден");
    expect(formatDenExact(4500)).toBe("4.500\u00a0ден");
  });
  it("is how a dish and a package write their price too", () => {
    expect(formatPrice(650)).toBe("650\u00a0ден");
    expect(formatPrice(1890.4)).toBe("1.890\u00a0ден");
  });
  it("keeps the sign of a menu's estimate with its amount: it was left alone at the end of a line", () => {
    expect(formatPricePerGuest(1940)).toBe("≈\u00a01.940\u00a0ден по гостин");
  });
});
