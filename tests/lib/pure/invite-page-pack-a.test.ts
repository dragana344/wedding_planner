import { describe, it, expect } from "vitest";
import { seatRoom, seatText } from "@/components/invite/SeatFinder";
import { eventAsksAllergies } from "@/lib/couple/rsvp-event-type";
import { canRecordInBrowser, formatTimer, mustStopRecording, pickRecorderMime, recordingExtension } from "@/components/invite/video-record";
import { readFileSync } from "node:fs";

describe("seatText (A6)", () => {
  it("writes the table and seat in capitals with an en dash", () => {
    expect(seatText({ table_label: "Маса 12", seat_number: 6, room_name: "Сала Лотос" })).toBe("МАСА 12 – СЕДИШТЕ 6");
  });
  it("adds МАСА to a bare number and keeps a named table", () => {
    expect(seatText({ table_label: "5", seat_number: 3, room_name: null })).toBe("МАСА 5 – СЕДИШТЕ 3");
    expect(seatText({ table_label: "Роднини", seat_number: 1, room_name: null })).toBe("РОДНИНИ – СЕДИШТЕ 1");
  });
  it("handles a table without a seat and the room as a separate line", () => {
    expect(seatText({ table_label: "Маса 2", seat_number: null, room_name: "Сала X" })).toBe("МАСА 2");
    expect(seatRoom({ table_label: "Маса 2", seat_number: null, room_name: "Сала X" })).toBe("Сала X");
    expect(seatRoom({ table_label: "Маса 2", seat_number: 1, room_name: " " })).toBeNull();
    expect(seatText({ table_label: "Маса 2", seat_number: 4, room_name: "Сала X" })).not.toContain("Сала");
  });
});

describe("eventAsksAllergies (A2)", () => {
  it("is on for every event type, weddings included", () => {
    for (const type of ["wedding", "birthday", "baptism", "baby_shower", "family", "other", "", null, undefined]) expect(eventAsksAllergies(type)).toBe(true);
  });
});

describe("video recording helpers (A3)", () => {
  it("picks the first supported format, or lets the browser choose", () => {
    expect(pickRecorderMime((t) => t === "video/webm")).toBe("video/webm");
    expect(pickRecorderMime((t) => t.startsWith("video/mp4"))).toBe("video/mp4");
    expect(pickRecorderMime(() => false)).toBe("");
  });
  it("names the file by format", () => {
    expect(recordingExtension("video/mp4;codecs=avc1")).toBe("mp4");
    expect(recordingExtension("video/webm;codecs=vp9")).toBe("webm");
  });
  it("formats the timer", () => {
    expect(formatTimer(7.9)).toBe("0:07");
    expect(formatTimer(65)).toBe("1:05");
    expect(formatTimer(-3)).toBe("0:00");
  });
  it("stops at the length limit or the size cap, never without a limit", () => {
    expect(mustStopRecording(30, 0, 30, 1000)).toBe(true);
    expect(mustStopRecording(29.9, 0, 30, 1000)).toBe(false);
    expect(mustStopRecording(9999, 0, null, 1000)).toBe(false);
    expect(mustStopRecording(5, 1000, null, 1000)).toBe(true);
  });
  it("falls back to the file input where MediaRecorder or getUserMedia is missing", () => {
    expect(canRecordInBrowser({})).toBe(false);
    expect(canRecordInBrowser({ MediaRecorder: function () {}, mediaDevices: {} })).toBe(false);
    expect(canRecordInBrowser({ MediaRecorder: function () {}, mediaDevices: { getUserMedia() {} } })).toBe(true);
  });
});

describe("FullInvitation sections (A1)", () => {
  const source = readFileSync("components/invite/FullInvitation.tsx", "utf8");
  it("has the agenda but no separate Локации section or nav entry", () => {
    expect(source).toContain('id="programa"');
    expect(source).not.toContain("lokacii");
    expect(source).not.toContain("Локации");
  });
});
