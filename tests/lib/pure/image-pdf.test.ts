// @vitest-environment node
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { imagePdf } from "@/lib/media/image-pdf";
import { FORMAT_MM } from "@/lib/media/qr-export";

// The QR card's PDF is written by hand (lib/media/image-pdf.ts), so the file itself is read here, byte by byte:
// a viewer repairs a broken one without a word, and a print shop's machine may not.
const TITLE = "QR картичка за албумот";
const RGB = [255, 0, 0, 0, 255, 0, 0, 0, 255, 10, 20, 30, 40, 50, 60, 70, 80, 90];
/** Three pixels by two, as a canvas gives them: with an alpha after every colour. */
const PIXELS = { width: 3, height: 2, data: new Uint8ClampedArray(RGB.flatMap((value, i) => (i % 3 === 2 ? [value, 255] : [value]))) };

async function card(format: keyof typeof FORMAT_MM = "a6") {
  const bytes = Buffer.from(await (await imagePdf(PIXELS, FORMAT_MM[format], TITLE)).arrayBuffer());
  const text = bytes.toString("latin1"); // one character is one byte
  const image = /\/Subtype \/Image [^\n]*\/Length (\d+) >>\nstream\n/.exec(text)!;
  const start = image.index + image[0].length;
  return { bytes, text, start, end: start + Number(image[1]) };
}

describe("imagePdf", () => {
  it.each([
    ["a6", "297.638", "419.528"],
    ["a5", "419.528", "595.276"],
    ["a4", "595.276", "841.890"],
  ] as const)("is one %s page, filled by the picture from edge to edge", async (format, width, height) => {
    const { text } = await card(format);
    expect(text).toContain(`/MediaBox [0 0 ${width} ${height}]`);
    expect(text).toContain(`stream\nq ${width} 0 0 ${height} 0 0 cm /Im0 Do Q\nendstream`);
    expect(text).toContain("/Count 1 ");
  });

  it("holds every pixel's colour as it was", async () => {
    const { bytes, text, start, end } = await card();
    expect([...inflateSync(bytes.subarray(start, end))]).toEqual(RGB);
    expect(text).toContain("/Width 3 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode");
    expect(text.slice(end)).toMatch(/^\nendstream\nendobj\n/);
  });

  it("says where each of its objects starts", async () => {
    const { text } = await card();
    const table = text.slice(Number(/\nstartxref\n(\d+)\n%%EOF\n$/.exec(text)![1]));
    const objects = text.match(/^\d+ 0 obj$/gm)!.length;
    expect(table.startsWith(`xref\n0 ${objects + 1}\n0000000000 65535 f \n`)).toBe(true);
    expect(table).toContain(`trailer\n<< /Size ${objects + 1} `);
    const offsets = [...table.matchAll(/^(\d{10}) 00000 n $/gm)].map((entry) => Number(entry[1]));
    expect(offsets.map((offset) => text.slice(offset, offset + 8))).toEqual(Array.from({ length: objects }, (_, i) => `${i + 1} 0 obj\n`));
  });

  it("carries its title in Cyrillic", async () => {
    const { text } = await card();
    const title = Buffer.from(/\/Title <([0-9a-f]+)>/.exec(text)![1], "hex");
    expect(title.swap16().toString("utf16le")).toBe(`\uFEFF${TITLE}`);
  });
});
