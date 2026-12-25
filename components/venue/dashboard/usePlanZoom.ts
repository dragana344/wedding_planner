"use client";

import { useEffect, useState } from "react";
import { fitZoom } from "@/lib/seating/zoom-to-fit";
import { PX_PER_CM } from "./FloorPlanCanvas";

const MIN_ZOOM = 0.1;

/**
 * The zoom at which a hall's plan stands whole in its box: as wide as the box,
 * and no higher than a window can show with its text and buttons. It follows the
 * box when that changes. Put `boxRef` on the element around the canvas.
 */
export function usePlanZoom(room: { width_cm: number; height_cm: number } | null) {
  const [box, boxRef] = useState<HTMLElement | null>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!box || !room) return;
    const fit = () => {
      const maxHeight = Math.max(220, Math.min(window.innerHeight * 0.48, 520));
      setZoom(Math.min(fitZoom(room.width_cm, PX_PER_CM, box.clientWidth, MIN_ZOOM), fitZoom(room.height_cm, PX_PER_CM, maxHeight, MIN_ZOOM)));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [box, room]);
  return { boxRef, zoom };
}
