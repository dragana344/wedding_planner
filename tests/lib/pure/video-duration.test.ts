import { describe, it, expect } from "vitest";
import { videoSeconds, type ReadBytes } from "@/lib/media/duration";
import { storedVideoFits } from "@/lib/media/limits";

// T1.4: the length comes from the uploaded file, not from what the page said.

const be = (value: number, bytes: number) => Array.from({ length: bytes }, (_, i) => Math.floor(value / 256 ** (bytes - 1 - i)) % 256);
const text = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const box = (name: string, content: number[]) => [...be(content.length + 8, 4), ...text(name), ...content];
const mvhd = (timescale: number, duration: number) => box("mvhd", [0, 0, 0, 0, ...be(0, 8), ...be(timescale, 4), ...be(duration, 4), ...be(0, 80)]);
const mvhdLong = (timescale: number, duration: number) => box("mvhd", [1, 0, 0, 0, ...be(0, 16), ...be(timescale, 4), ...be(duration, 8), ...be(0, 80)]);
const ftyp = box("ftyp", text("isom0000"));

function seconds(extension: "mp4" | "mov" | "webm", bytes: number[]) {
  const file = Uint8Array.from(bytes);
  const read: ReadBytes = async (start, length) => (start >= file.length ? null : file.slice(start, start + length));
  return videoSeconds(extension, file.length, read);
}

describe("videoSeconds", () => {
  it("reads an MP4's movie header, before or after the frames", async () => {
    expect(await seconds("mp4", [...ftyp, ...box("moov", mvhd(1000, 12_500)), ...box("mdat", be(0, 40))])).toBe(12.5);
    expect(await seconds("mov", [...ftyp, ...box("mdat", be(0, 4000)), ...box("moov", [...box("free", be(0, 9)), ...mvhd(600, 54_000)])])).toBe(90);
  });

  it("reads the 64-bit header and a 64-bit box size", async () => {
    const mdat = [0, 0, 0, 1, ...text("mdat"), ...be(16 + 30, 8), ...be(0, 30)];
    expect(await seconds("mp4", [...ftyp, ...mdat, ...box("moov", mvhdLong(90_000, 2_700_000))])).toBe(30);
  });

  it("does not know the length of a fragmented recording or a cut-off file", async () => {
    expect(await seconds("mp4", [...ftyp, ...box("moov", mvhd(1000, 0))])).toBeNull();
    expect(await seconds("mp4", ftyp)).toBeNull();
    expect(await seconds("mp4", [...ftyp, 0, 0, 0, 2, ...text("moov")])).toBeNull();
  });

  const webm = (info: number[]) => [0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0xff, 0x15, 0x49, 0xa9, 0x66, 0x80 + info.length, ...info];
  const scale = [0x2a, 0xd7, 0xb1, 0x83, ...be(1_000_000, 3)];
  const float64 = (n: number) => Array.from(new Uint8Array(new Float64Array([n]).buffer)).reverse();

  it("reads a WebM's duration, and knows when the browser left it out", async () => {
    expect(await seconds("webm", webm([...scale, 0x44, 0x89, 0x88, ...float64(45_000)]))).toBe(45);
    expect(await seconds("webm", webm([...scale, 0x4d, 0x80, 0x83, ...text("abc")]))).toBeNull();
    expect(await seconds("webm", [0x1a, 0x45, 0xdf, 0xa3])).toBeNull();
  });
});

describe("storedVideoFits", () => {
  const MB = 1024 ** 2;
  it("compares the file's own length, with a moment's tolerance for a recording stopped at the limit", () => {
    expect(storedVideoFits(30, 30.6, 10)).toBe(true);
    expect(storedVideoFits(30, 33, 10)).toBe(false);
    expect(storedVideoFits(null, 5000, 10)).toBe(true);
  });
  it("limits a file that does not say its length by its size", () => {
    expect(storedVideoFits(30, null, 12 * MB)).toBe(true);
    expect(storedVideoFits(30, null, 400 * MB)).toBe(false);
    expect(storedVideoFits(null, null, 400 * MB)).toBe(true);
  });
});
