"use client";

import { useEffect, useState } from "react";

/**
 * The end of the invitation for a guest who is coming: a QR code (and the
 * same link as text) to the event's photo album, where they add their photos
 * after the day. `albumPath` is "/e/<token>" from the server.
 */
export function AlbumQr({ albumPath, color, mutedColor, lineColor, cardBg }: { albumPath: string; color: string; mutedColor: string; lineColor: string; cardBg: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  // After mount: the link's origin is the browser's, like the invitation link.
  useEffect(() => {
    const full = `${window.location.origin}${albumPath}`;
    setUrl(full);
    let cancelled = false;
    // The qrcode library is fetched here, when the code is drawn, not with the invitation's first load.
    import("qrcode")
      .then(({ default: QRCode }) => QRCode.toString(full, { type: "svg", margin: 1 }))
      .then((out) => {
        if (!cancelled) setSvg(out);
      })
      .catch(() => {
        if (!cancelled) setSvg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [albumPath]);

  return (
    <section
      id="fotografii"
      aria-label="Фотографии"
      style={{ margin: "0 0 40px", padding: "22px 20px", textAlign: "center", borderRadius: 18, border: `1px solid ${lineColor}`, background: cardBg, color }}
    >
      <p style={{ margin: "0 0 14px", fontSize: 17, lineHeight: 1.5 }}>Скенирајте го QR-кодот и споделете ги вашите фотографии од нашиот посебен ден.</p>
      {svg ? (
        // The SVG is generated here by the qrcode library from our own URL.
        <div role="img" aria-label="QR-код за албумот со фотографии" style={{ width: 168, height: 168, margin: "0 auto", background: "#fff", padding: 6, borderRadius: 8 }} dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <div aria-hidden style={{ width: 168, height: 168, margin: "0 auto" }} />
      )}
      {url ? (
        <p style={{ margin: "14px 0 0", fontSize: 15, wordBreak: "break-all" }}>
          <a href={url} style={{ color: mutedColor, textDecoration: "underline" }}>
            {url.replace(/^https?:\/\//, "")}
          </a>
        </p>
      ) : null}
    </section>
  );
}
