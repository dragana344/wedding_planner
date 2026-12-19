"use client";

import { useEffect, useState } from "react";

/**
 * "Потврди" at the bottom of the shared invitation, so a guest does not have
 * to scroll for the form. Gone while the form itself is on screen.
 */
export function StickyAnswer({ accent, lineColor, targetId = "potvrda" }: { accent: string; lineColor: string; targetId?: string }) {
  const [formVisible, setFormVisible] = useState(false);
  useEffect(() => {
    const form = document.getElementById(targetId);
    if (!form || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setFormVisible(entry.isIntersecting));
    observer.observe(form);
    return () => observer.disconnect();
  }, [targetId]);

  if (formVisible) return null;
  return (
    <div style={{ position: "fixed", insetInline: 0, bottom: 0, zIndex: 5, display: "flex", justifyContent: "center", padding: "0 20px calc(14px + env(safe-area-inset-bottom))", pointerEvents: "none" }}>
      <a
        href={`#${targetId}`}
        style={{
          pointerEvents: "auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          maxWidth: 340,
          minHeight: 50,
          borderRadius: 999,
          background: accent,
          border: `1px solid ${lineColor}`,
          color: "#fff",
          fontSize: 18,
          fontWeight: 600,
          textDecoration: "none",
          boxShadow: "0 8px 22px rgba(0, 0, 0, 0.28)",
        }}
      >
        Потврди доаѓање
      </a>
    </div>
  );
}
