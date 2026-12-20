"use client";

import { useEffect, useRef, useState } from "react";
import { PX_PER_CM } from "../FloorPlanCanvas";
import { fitZoom } from "@/lib/seating/zoom-to-fit";
import { Icon } from "@/components/venue/shell/Icon";
import type { Room } from "@/lib/venue/rooms";
import { PALETTE_BUTTON_CLASS, type SeatingLook } from "./types";

/** Low enough for a wide room to fit a phone. */
const ZOOM_MIN = 0.25;

/**
 * The plan's zoom: the level, the fit-to-width on entering a room, and the
 * +/- / reset control of either look. Attach `wrapRef` to the element that
 * holds the canvas; its width is what a wide room is fitted into.
 */
export function useCanvasZoom(room: Room, look: SeatingLook) {
  const [zoom, setZoom] = useState(1);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Project C: a wide room starts zoomed to fit the visible width instead of
  // overflowing into a horizontal scrollbar at 100% — once per room, not a
  // live resize behaviour; the manual +/- buttons still work from there.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setZoom(fitZoom(room.width_cm, PX_PER_CM, el.clientWidth, ZOOM_MIN));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);

  const zoomOut = () => setZoom((z) => Math.max(ZOOM_MIN, +(z - 0.25).toFixed(2)));
  const zoomIn = () => setZoom((z) => Math.min(2, +(z + 0.25).toFixed(2)));

  const controls =
    look === "couple" ? (
      <div className="cs-zoom" role="group" aria-label="Зум">
        <button type="button" aria-label="Одзумирај" onClick={zoomOut}>
          <Icon name="minus" size="sm" />
        </button>
        <button type="button" onClick={() => setZoom(1)} className="cs-zoom-val" title="Врати на 100%">
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" aria-label="Зумирај" onClick={zoomIn}>
          <Icon name="plus" size="sm" />
        </button>
      </div>
    ) : (
        <div className="flex items-center gap-1" role="group" aria-label="Зум">
          <button type="button" aria-label="Одзумирај" onClick={zoomOut} className={PALETTE_BUTTON_CLASS}>
            −
          </button>
          <button type="button" onClick={() => setZoom(1)} className={PALETTE_BUTTON_CLASS} title="Врати на 100%">
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" aria-label="Зумирај" onClick={zoomIn} className={PALETTE_BUTTON_CLASS}>
            +
          </button>
        </div>
    );

  return { zoom, wrapRef, controls };
}
