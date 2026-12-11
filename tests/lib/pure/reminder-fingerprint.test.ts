// @vitest-environment node
import { describe, it, expect } from "vitest";
import { reminderFingerprint, type ReminderContent } from "@/lib/couple/reminder-fingerprint";

const base: ReminderContent = { eventType: "wedding", coupleNames: "Ана и Марко", eventDate: "2027-07-20", venueName: "Салата", menuCount: 0 };

describe("reminderFingerprint (0223)", () => {
  it("is deterministic", () => {
    expect(reminderFingerprint(base)).toBe(reminderFingerprint({ ...base }));
    expect(reminderFingerprint(base)).toMatch(/^v1-[0-9a-f]{24}$/);
  });

  it("changes with what the message says", () => {
    const f = reminderFingerprint(base);
    expect(reminderFingerprint({ ...base, coupleNames: "Ана и Игор" })).not.toBe(f);
    expect(reminderFingerprint({ ...base, eventDate: "2027-07-21" })).not.toBe(f);
    expect(reminderFingerprint({ ...base, venueName: "Друга сала" })).not.toBe(f);
    expect(reminderFingerprint({ ...base, eventType: "birthday" })).not.toBe(f);
    expect(reminderFingerprint({ ...base, menuCount: 2 })).not.toBe(f);
  });

  it("does not change with what the message does not say", () => {
    const f = reminderFingerprint(base);
    expect(reminderFingerprint({ ...base, eventType: null })).toBe(f);
    expect(reminderFingerprint({ ...base, eventType: undefined })).toBe(f);
    // Zero or one menu: no choice to make either way; two or more: the same wording.
    expect(reminderFingerprint({ ...base, menuCount: 1 })).toBe(f);
    expect(reminderFingerprint({ ...base, menuCount: 3 })).toBe(reminderFingerprint({ ...base, menuCount: 2 }));
    // Any non-wedding occasion is "прославата".
    expect(reminderFingerprint({ ...base, eventType: "birthday" })).toBe(reminderFingerprint({ ...base, eventType: "baptism" }));
  });
});
