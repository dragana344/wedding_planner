// @vitest-environment node
import { describe, it, expect } from "vitest";
import { reminderNoticeFor, type Reminder } from "@/lib/couple/reminders";

const SEND_AT = "2027-07-05T08:00:00.000Z";
const base: Reminder = { sendAt: SEND_AT, status: "scheduled", isDefault: true, sentAt: null, sentCount: 0, dateChange: null, confirmed: false };
const ctx = (now: string) => ({ now: new Date(now), eventDate: "2027-07-20", today: now.slice(0, 10) });

describe("reminderNoticeFor (0216)", () => {
  it("heads up from three days before the send time until it, and not outside", () => {
    expect(reminderNoticeFor(base, ctx("2027-07-02T07:59:59Z"))).toBeNull();
    expect(reminderNoticeFor(base, ctx("2027-07-02T08:00:00Z"))).toEqual({ kind: "heads_up", sendAt: SEND_AT });
    expect(reminderNoticeFor(base, ctx("2027-07-05T07:59:59Z"))).toEqual({ kind: "heads_up", sendAt: SEND_AT });
    expect(reminderNoticeFor(base, ctx("2027-07-05T08:00:00Z"))).toBeNull();
  });

  it("no heads up once confirmed, switched off, sending or sent", () => {
    const now = ctx("2027-07-03T10:00:00Z");
    expect(reminderNoticeFor({ ...base, confirmed: true }, now)).toBeNull();
    expect(reminderNoticeFor({ ...base, status: "cancelled" }, now)).toBeNull();
    expect(reminderNoticeFor({ ...base, status: "sending" }, now)).toBeNull();
    expect(reminderNoticeFor({ ...base, status: "sent" }, now)).toBeNull();
  });

  it("held when the date change switched it off as too close", () => {
    const held: Reminder = { ...base, status: "cancelled", dateChange: "too_close" };
    expect(reminderNoticeFor(held, ctx("2027-06-01T10:00:00Z"))).toEqual({ kind: "held", sendAt: SEND_AT });
  });

  it("nothing for an event that is over", () => {
    const held: Reminder = { ...base, status: "cancelled", dateChange: "too_close" };
    const over = { now: new Date("2027-07-03T10:00:00Z"), eventDate: "2027-07-02", today: "2027-07-03" };
    expect(reminderNoticeFor(held, over)).toBeNull();
    expect(reminderNoticeFor(base, over)).toBeNull();
  });

  it("held and resend only for an event strictly ahead; heads-up still on the event's day", () => {
    const held: Reminder = { ...base, status: "cancelled", dateChange: "too_close" };
    const moved: Reminder = { ...base, status: "cancelled", dateChange: "moved_after_sent", sentAt: "2027-06-01T08:00:00.000Z", sentCount: 3 };
    const eve = { now: new Date("2027-07-19T10:00:00Z"), eventDate: "2027-07-20", today: "2027-07-19" };
    const day = { now: new Date("2027-07-20T10:00:00Z"), eventDate: "2027-07-20", today: "2027-07-20" };
    expect(reminderNoticeFor(held, eve)).toEqual({ kind: "held", sendAt: SEND_AT });
    expect(reminderNoticeFor(moved, eve)).toEqual({ kind: "resend", sendAt: SEND_AT, reason: "date" });
    expect(reminderNoticeFor(held, day)).toBeNull();
    expect(reminderNoticeFor(moved, day)).toBeNull();
    expect(reminderNoticeFor({ ...moved, status: "sent", dateChange: null }, { ...day, detailsStale: true })).toBeNull();
  });

  it("resend with reason details: sent, someone reached, details stale, event ahead", () => {
    const sent: Reminder = { ...base, status: "sent", sentAt: "2027-06-01T08:00:00.000Z", sentCount: 3 };
    const ahead = { now: new Date("2027-06-20T10:00:00Z"), eventDate: "2027-07-20", today: "2027-06-20" };
    expect(reminderNoticeFor(sent, { ...ahead, detailsStale: true })).toEqual({ kind: "resend", sendAt: SEND_AT, reason: "details" });
    expect(reminderNoticeFor(sent, { ...ahead, detailsStale: false })).toBeNull();
    expect(reminderNoticeFor(sent, ahead)).toBeNull();
    expect(reminderNoticeFor({ ...sent, sentCount: 0 }, { ...ahead, detailsStale: true })).toBeNull();
    expect(reminderNoticeFor({ ...sent, status: "scheduled" }, { ...ahead, detailsStale: true })).toBeNull();
    expect(reminderNoticeFor(sent, { ...ahead, eventDate: "2027-06-19", detailsStale: true })).toBeNull();
  });
});
