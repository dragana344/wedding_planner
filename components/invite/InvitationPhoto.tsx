"use client";

import Image from "next/image";
import { useState } from "react";

const PUBLIC_PATH = "/storage/v1/object/public/";

/**
 * Whether next/image's optimizer can serve `src`: only what next.config.mjs
 * allows in images.remotePatterns (the project's Storage origin, public
 * objects) and what the optimizer will fetch (it refuses loopback and private
 * addresses, so a local Supabase stays a plain <img>). A blob: or data: preview,
 * a signed URL or any other origin is never optimizable.
 */
export function isOptimizablePhoto(src: string, supabaseUrl: string | undefined): boolean {
  if (!supabaseUrl) return false;
  let photo: URL;
  let storage: URL;
  try {
    photo = new URL(src);
    storage = new URL(supabaseUrl);
  } catch {
    return false;
  }
  if (photo.protocol !== storage.protocol || photo.hostname !== storage.hostname || photo.port !== storage.port) return false;
  if (!photo.pathname.startsWith(PUBLIC_PATH)) return false;
  const host = photo.hostname;
  if (host === "localhost" || host.endsWith(".local") || host.startsWith("[") || /^(127|10|0)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  return true;
}

/**
 * The couple's photo in the arch. `style` is the box the page has always drawn
 * (width, 3:4 ratio, crop, border, padding); this only changes where the pixels
 * come from. next/image serves a resized copy of a public Storage photo; if
 * that fails, the original is shown, as it was before.
 */
export function InvitationPhoto({ src, style, preload }: { src: string; style: React.CSSProperties; preload: boolean }) {
  const [useOriginal, setUseOriginal] = useState(false);
  if (useOriginal || !isOptimizablePhoto(src, process.env.NEXT_PUBLIC_SUPABASE_URL)) {
    // eslint-disable-next-line @next/next/no-img-element -- not servable by the optimizer (blob:/data: preview, signed or non-Storage URL, local Storage) or it failed
    return <img src={src} alt="" style={style} />;
  }
  return (
    <Image
      src={src}
      alt=""
      width={220}
      height={293}
      sizes="(max-width: 354px) 62vw, 220px"
      preload={preload}
      onError={() => setUseOriginal(true)}
      style={{ ...style, height: "auto" }}
    />
  );
}
