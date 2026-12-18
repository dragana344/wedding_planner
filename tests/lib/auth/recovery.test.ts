import { describe, it, expect } from "vitest";
import { isRecoverySession } from "@/lib/auth/recovery";
import { adminUrlFrom } from "@/lib/admin/host";

const NOW = 1_800_000_000_000;
const at = (secondsAgo: number) => NOW / 1000 - secondsAgo;

describe("isRecoverySession", () => {
  it("accepts a session opened from an emailed link within the hour, also after the second step", () => {
    expect(isRecoverySession({ amr: [{ method: "otp", timestamp: at(60) }] }, NOW)).toBe(true);
    expect(isRecoverySession({ amr: [{ method: "recovery", timestamp: at(60) }] }, NOW)).toBe(true);
    expect(isRecoverySession({ amr: [{ method: "totp", timestamp: at(5) }, { method: "otp", timestamp: at(60) }] }, NOW)).toBe(true);
  });

  it("refuses a password session, an old link, and anything unreadable", () => {
    expect(isRecoverySession({ amr: [{ method: "password", timestamp: at(60) }] }, NOW)).toBe(false);
    expect(isRecoverySession({ amr: [{ method: "otp", timestamp: at(60) }, { method: "password", timestamp: at(60) }] }, NOW)).toBe(false);
    expect(isRecoverySession({ amr: [{ method: "otp", timestamp: at(3601) }] }, NOW)).toBe(false);
    expect(isRecoverySession({ amr: [{ method: "otp" }] }, NOW)).toBe(false);
    expect(isRecoverySession({ amr: ["otp"] }, NOW)).toBe(false);
    expect(isRecoverySession({}, NOW)).toBe(false);
    expect(isRecoverySession(null, NOW)).toBe(false);
  });
});

describe("adminUrlFrom", () => {
  it("points to the admin host from the main site and stays put on the admin host", () => {
    expect(adminUrlFrom({ protocol: "https:", host: "example.mk" })).toBe("https://admin.example.mk/");
    expect(adminUrlFrom({ protocol: "https:", host: "www.example.mk" })).toBe("https://admin.example.mk/");
    expect(adminUrlFrom({ protocol: "http:", host: "127.0.0.1:3000" })).toBe("http://admin.localhost:3000/");
    expect(adminUrlFrom({ protocol: "https:", host: "admin.example.mk" })).toBe("/admin");
  });
});
