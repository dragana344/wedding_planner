// How long an uploaded video really is, read from the file itself: the
// browser's own number is only what the guest's page says. Pure, with the
// bytes fetched through `read`, so a 500 MB file costs a few small reads.

/** Bytes [start, start + length) of the file (fewer at its end), or null past it. */
export type ReadBytes = (start: number, length: number) => Promise<Uint8Array | null>;

const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);
const u64 = (b: Uint8Array, at: number) => u32(b, at) * 2 ** 32 + u32(b, at + 4);
const name = (b: Uint8Array, at: number) => String.fromCharCode(...Array.from(b.subarray(at, at + 4)));

/** More boxes than any real file has at one level before its header. */
const MAX_BOXES = 200;

/** The first box called `wanted` between `from` and `end`: where its content starts and the box ends. */
async function findBox(read: ReadBytes, wanted: string, from: number, end: number): Promise<{ start: number; end: number } | null> {
  let at = from;
  for (let i = 0; i < MAX_BOXES && at + 8 <= end; i++) {
    const head = await read(at, 16);
    if (!head || head.length < 8) return null;
    let size = u32(head, 0);
    let header = 8;
    if (size === 1) {
      if (head.length < 16) return null;
      size = u64(head, 8);
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header) return null;
    if (name(head, 4) === wanted) return { start: at + header, end: Math.min(end, at + size) };
    at += size;
  }
  return null;
}

/** MP4 / MOV: the movie header (moov > mvhd). Null when it has no length (a fragmented recording). */
async function movieSeconds(read: ReadBytes, size: number): Promise<number | null> {
  const moov = await findBox(read, "moov", 0, size);
  const mvhd = moov && (await findBox(read, "mvhd", moov.start, moov.end));
  if (!mvhd) return null;
  const b = await read(mvhd.start, 32);
  if (!b || b.length < 32) return null;
  const long = b[0] === 1;
  const timescale = u32(b, long ? 20 : 12);
  const duration = long ? u64(b, 24) : u32(b, 16);
  const unknown = long ? duration >= 2 ** 64 - 2 ** 12 : duration === 0xffffffff;
  return timescale > 0 && duration > 0 && !unknown ? duration / timescale : null;
}

/** An EBML size at `at`: the value and how many bytes it takes; null when it is cut off. */
function ebmlSize(b: Uint8Array, at: number): { value: number; length: number } | null {
  const first = b[at];
  if (!first) return null;
  const length = Math.clz32(first) - 23;
  if (at + length > b.length) return null;
  let value = first & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + b[at + i];
  return { value, length };
}

const WEBM_HEAD_BYTES = 64 * 1024;

/** WebM: Segment > Info > Duration. Null when the recorder left it out, as browsers do. */
async function webmSeconds(read: ReadBytes): Promise<number | null> {
  const b = await read(0, WEBM_HEAD_BYTES);
  if (!b) return null;
  let at = -1;
  for (let i = 0; i + 4 < b.length; i++) {
    if (b[i] === 0x15 && b[i + 1] === 0x49 && b[i + 2] === 0xa9 && b[i + 3] === 0x66) {
      at = i + 4;
      break;
    }
  }
  const info = at < 0 ? null : ebmlSize(b, at);
  if (!info) return null;
  at += info.length;
  const end = Math.min(b.length, at + info.value);
  let scale = 1_000_000;
  let ticks: number | null = null;
  while (at < end) {
    const idLength = Math.clz32(b[at]) - 23;
    if (idLength > 4) return null;
    let id = 0;
    for (let i = 0; i < idLength; i++) id = id * 256 + (b[at + i] ?? 0);
    const size = ebmlSize(b, at + idLength);
    if (!size) break;
    const from = at + idLength + size.length;
    if (from + size.value > b.length) break;
    if (id === 0x2ad7b1) {
      scale = 0;
      for (let i = 0; i < size.value; i++) scale = scale * 256 + b[from + i];
    } else if (id === 0x4489 && (size.value === 4 || size.value === 8)) {
      const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
      ticks = size.value === 4 ? view.getFloat32(from) : view.getFloat64(from);
    }
    at = from + size.value;
  }
  const seconds = ticks === null ? NaN : (ticks * scale) / 1e9;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

/** The video's length in seconds, or null when the file does not say. */
export async function videoSeconds(extension: "mp4" | "mov" | "webm", size: number, read: ReadBytes): Promise<number | null> {
  return extension === "webm" ? webmSeconds(read) : movieSeconds(read, size);
}
