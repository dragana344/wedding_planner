"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { PX_PER_CM } from "./FloorPlanCanvas";
import { fitZoom } from "@/lib/seating/zoom-to-fit";
import { getVenueLogoUrl } from "@/lib/venue/venue-profile";

// Low enough to see a big hall whole on a phone.
const ZOOM_MIN = 0.15;
const ZOOM_MAX = 1.4;
const ZOOM_STEP = 0.15;

/** Safari on an iPhone keeps full screen for videos, so there the button would do nothing. */
const fullscreenOffered = () => Boolean(document.fullscreenEnabled);
const neverChanges = () => () => {};

/** Purely decorative gold corner flourish for the canvas frame — never
 * intercepts pointer events, so it can't interfere with dragging elements. */
function CanvasCorner({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 64 40" className="rp-canvas-corner" style={flip ? { transform: "scaleX(-1)" } : undefined} aria-hidden>
      <path d="M2 36c16-2 29-12 36-30" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" />
      <ellipse cx="16" cy="27" rx="5.2" ry="2.6" transform="rotate(-38 16 27)" fill="currentColor" />
      <ellipse cx="27" cy="16" rx="4.6" ry="2.3" transform="rotate(-38 27 16)" fill="currentColor" />
      <ellipse cx="36" cy="7" rx="3.8" ry="1.9" transform="rotate(-38 36 7)" fill="currentColor" />
    </svg>
  );
}

function ZoomButtons({ zoom, setZoom }: { zoom: number; setZoom: React.Dispatch<React.SetStateAction<number>> }) {
  return (
    <div className="qb-zoom">
      <button
        type="button"
        className="sq"
        aria-label="Намали"
        onClick={() => setZoom((z) => Math.max(ZOOM_MIN, +(z - ZOOM_STEP).toFixed(2)))}
      >
        <Icon name="minus" size="sm" />
      </button>
      <button type="button" className="rp-zoom-pct" aria-label="Ресетирај зум" onClick={() => setZoom(1)}>
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        className="sq"
        aria-label="Зголеми"
        onClick={() => setZoom((z) => Math.min(ZOOM_MAX, +(z + ZOOM_STEP).toFixed(2)))}
      >
        <Icon name="plus" size="sm" />
      </button>
    </div>
  );
}

/**
 * How the plan is shown: zoom (fit once per room, then manual), the box that
 * follows the zoom, fullscreen of the canvas frame and the venue logo
 * watermark. Gives back the zoom/fit/fullscreen toolbar part and the frame
 * that wraps the canvas; `refit` is for the page after the room size changes.
 */
export function useRoomViewport({
  roomId,
  venueId,
  widthCm,
  heightCm,
}: {
  roomId: string;
  venueId: string;
  widthCm: number;
  heightCm: number;
}) {
  // Project C: a wide room starts zoomed to fit the visible width instead of
  // overflowing into a horizontal scrollbar at 100% — already wired into the
  // event-seating, reservations and new-event-wizard canvases; this was the
  // one canvas (the room-template/preset editor) that got missed. Fit once
  // per room, not a live-resize behaviour — the manual +/- buttons and the
  // re-fit after saving new dimensions below still work from there.
  const [zoom, setZoom] = useState(1);
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  /** The zoom that shows the whole room: its width always; on a phone also
   * its height, so nothing is off screen. */
  function wholeRoomZoom(w: number, h: number): number {
    const el = canvasWrapRef.current;
    if (!el) return 1;
    const cs = getComputedStyle(el);
    const inner = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const byWidth = fitZoom(w, PX_PER_CM, inner, ZOOM_MIN);
    if (window.innerWidth > 900) return byWidth;
    return Math.min(byWidth, fitZoom(h, PX_PER_CM, window.innerHeight * 0.6, ZOOM_MIN));
  }
  useEffect(() => {
    setZoom(wholeRoomZoom(widthCm, heightCm));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);
  // The box around the canvas follows the zoom: a CSS scale alone leaves the
  // full-size footprint behind it as empty space.
  const canvasZoomRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = canvasZoomRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setCanvasSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hasFullscreen = useSyncExternalStore(neverChanges, fullscreenOffered, () => false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    function onChange() {
      setIsFullscreen(document.fullscreenElement === canvasWrapRef.current);
    }
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void canvasWrapRef.current?.requestFullscreen();
    }
  }

  // Project C: the venue's own logo, watermarked over the floor plan.
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  useEffect(() => {
    getVenueLogoUrl(venueId)
      .then(setLogoUrl)
      .catch(() => {});
  }, [venueId]);

  function refit(w: number, h: number) {
    setZoom(wholeRoomZoom(w, h));
  }

  const controls = (
    <>
      <ZoomButtons zoom={zoom} setZoom={setZoom} />
      <button type="button" className="btn btn-ghost rp-fit" onClick={() => setZoom(wholeRoomZoom(widthCm, heightCm))}>
        <Icon name="resize" size="sm" /> Цела сала
      </button>
      {hasFullscreen ? (
        <button type="button" className="btn btn-ghost" onClick={toggleFullscreen}>
          <Icon name="expand" size="sm" /> {isFullscreen ? "Излез од цел екран" : "Цел екран"}
        </button>
      ) : null}
    </>
  );

  const frame = (canvas: ReactNode) => (
    <div ref={canvasWrapRef} className="qb-canvas-wrap rp-canvas-wrap">
      <CanvasCorner />
      <CanvasCorner flip />
      {isFullscreen ? (
        <div className="rp-fullscreen-toolbar">
          <ZoomButtons zoom={zoom} setZoom={setZoom} />
          <button type="button" className="btn btn-ghost" onClick={toggleFullscreen}>
            <Icon name="x" size="sm" /> Излез<span className="rp-fs-more">&nbsp;од цел екран</span>
          </button>
        </div>
      ) : null}
      <div className="rp-canvas-sizer" style={canvasSize ? { width: canvasSize.w * zoom, height: canvasSize.h * zoom } : undefined}>
        <div ref={canvasZoomRef} className="qb-canvas-zoom" style={{ transform: `scale(${zoom})` }}>
          {canvas}
        </div>
      </div>
    </div>
  );

  return { zoom, logoUrl, refit, controls, frame };
}
