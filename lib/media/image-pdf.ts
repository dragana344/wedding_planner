// Client-only: a PDF of one page that is exactly one picture, for the album QR card (C5). Written out by hand,
// because the PDF library needs WebAssembly in the browser and the site's Content-Security-Policy refuses that
// (SEC-001). On the server the library stays: the keepsake book and the kitchen's list have text and many pages.

/** Everything in the file but the packed picture is ASCII, so a string is as many bytes long as it has characters. */
type Part = string | Uint8Array<ArrayBuffer>;

/** The picture's colours without its alpha (the card is opaque), packed without loss the way /FlateDecode reads them. */
async function pack({ data, width, height }: Pick<ImageData, "data" | "width" | "height">): Promise<Uint8Array<ArrayBuffer>> {
  const rgb = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; to < rgb.length; from += 4) {
    rgb[to++] = data[from];
    rgb[to++] = data[from + 1];
    rgb[to++] = data[from + 2];
  }
  const packed = new Blob([rgb]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}

export async function imagePdf(image: Pick<ImageData, "data" | "width" | "height">, mm: { width: number; height: number }, title: string): Promise<Blob> {
  const [width, height] = [mm.width, mm.height].map((side) => ((side * 72) / 25.4).toFixed(3)); // in points
  const packed = await pack(image);
  const draw = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`;
  const utf16 = title.split("").map((unit) => unit.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  const objects: Part[][] = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`],
    [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`],
    [
      `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`,
      packed,
      "\nendstream",
    ],
    [`<< /Title <feff${utf16}> >>`],
  ];

  const file: Part[] = [];
  let size = 0;
  const add = (...parts: Part[]) => {
    for (const part of parts) {
      file.push(part);
      size += part.length;
    }
  };
  // The second line, four bytes above 127, tells programs that the file is not text.
  add("%PDF-1.4\n", new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const offsets = objects.map((body, i) => {
    const offset = size;
    add(`${i + 1} 0 obj\n`, ...body, "\nendobj\n");
    return offset;
  });
  const table = size;
  add(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${table}\n%%EOF\n`,
  );
  return new Blob(file, { type: "application/pdf" });
}
