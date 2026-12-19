"use client";

import { useEffect, useRef, useState } from "react";

export const PX_PER_CM = 0.4;

/** A dashed frame around grouped tables (B3); purely visual. */
export interface CanvasGroup {
  id: string;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  height_cm: number;
  label: string;
}

const GROUP_PAD_CM = 30;

export interface CanvasElement {
  id: string;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  height_cm: number;
  color: string;
  label: string | null;
  shape: "rect" | "circle";
  locked?: boolean;
  rotationDeg?: number;
  /** Gold outline: picked in the "Сите маси" view. */
  highlighted?: boolean;
  /** Seat fill state of a table (B5), exposed for tests and styling. */
  occupancy?: "free" | "partial" | "full";
  /** Small second line under the label, e.g. "7/10". */
  badge?: string;
  /** Round tables only: draws a ring of small chair marks around the rim when set. Purely visual. */
  seatCount?: number;
}

interface DragInfo {
  mode: "move" | "resize" | "rotate";
  id: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  origXCm: number;
  origYCm: number;
  origWidthCm: number;
  origHeightCm: number;
  centerPageX?: number;
  centerPageY?: number;
  startAngleDeg?: number;
  origRotationDeg?: number;
}

interface LiveRotation {
  id: string;
  deg: number;
}

interface LiveGeometry {
  id: string;
  x_cm: number;
  y_cm: number;
  width_cm: number;
  height_cm: number;
}

const MIN_SIZE_CM = 20;
const LABEL_LINE_HEIGHT_PX = 13;

/**
 * Splits a table label into at most two lines so a long custom name (e.g.
 * "Кумови на невестата") stays inside the table's outline instead of
 * overflowing it, instead of just overflowing as one line. Character-width
 * is an estimate (SVG text has no layout-time measurement without touching
 * the DOM) — good enough for a label, not meant to be exact.
 */
function wrapLabel(label: string, maxWidthPx: number, fontSize: number): string[] {
  const avgCharWidthPx = fontSize * 0.58;
  const maxChars = Math.max(3, Math.floor(maxWidthPx / avgCharWidthPx));
  if (label.length <= maxChars) return [label];

  const words = label.split(" ");
  if (words.length === 1) {
    const mid = Math.ceil(label.length / 2);
    return [label.slice(0, mid), label.slice(mid)];
  }
  let line1 = "";
  let i = 0;
  for (; i < words.length; i++) {
    const candidate = line1 ? `${line1} ${words[i]}` : words[i];
    if (candidate.length > maxChars && line1) break;
    line1 = candidate;
  }
  const line2 = words.slice(i).join(" ");
  return line2 ? [line1, line2] : [line1];
}

/** Chair size scales with the table's own footprint, not the zoom level, so
 * a big banquet table gets visibly bigger chairs than a small 2-top. */
function chairSize(refPx: number): { w: number; h: number; gap: number } {
  const w = Math.max(7, Math.min(22, refPx * 0.42));
  return { w, h: w * 0.65, gap: Math.max(2, refPx * 0.07) };
}

/** The selected table's own chairs get their seat number overlaid (1-based,
 * same order TableSeatsPanel lists them in) so the two views read as one. */
function chairRect(key: number, cx: number, cy: number, w: number, h: number, angleDeg: number, color: string, seatNumber?: number) {
  return (
    <g key={key}>
      <rect
        x={cx - w / 2}
        y={cy - h / 2}
        width={w}
        height={h}
        rx={2}
        fill={color}
        fillOpacity={0.85}
        stroke={color}
        strokeWidth={0.75}
        transform={angleDeg ? `rotate(${angleDeg} ${cx} ${cy})` : undefined}
      />
      {seatNumber ? (
        <text
          data-testid="seat-number"
          x={cx}
          y={cy}
          fontSize={Math.max(7, Math.min(h, w) * 0.85)}
          fontWeight={600}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#171717"
          stroke="#ffffff"
          strokeWidth={2}
          paintOrder="stroke"
          pointerEvents="none"
        >
          {seatNumber}
        </text>
      ) : null}
    </g>
  );
}

/** A ring of chair marks around a round table's rim, radially oriented and
 * tinted to match the table's own status color (like the table "blooming"
 * into its seats), the same visual language the reference photo uses. */
function renderChairsCircle(cx: number, cy: number, radiusPx: number, seatCount: number, color: string, numbered = false) {
  if (!seatCount || seatCount <= 0) return null;
  const { w: chairW, h: chairH, gap: gapPx } = chairSize(radiusPx);
  return Array.from({ length: seatCount }, (_, i) => {
    const angleDeg = (360 / seatCount) * i - 90;
    const angleRad = (angleDeg * Math.PI) / 180;
    const chairCx = cx + (radiusPx + gapPx + chairH / 2) * Math.cos(angleRad);
    const chairCy = cy + (radiusPx + gapPx + chairH / 2) * Math.sin(angleRad);
    return chairRect(i, chairCx, chairCy, chairW, chairH, angleDeg + 90, color, numbered ? i + 1 : undefined);
  });
}

/** Same idea for a rectangular table: chairs spread along all four sides,
 * allocated in proportion to each side's length. */
function renderChairsRect(x: number, y: number, width: number, height: number, seatCount: number, color: string, numbered = false) {
  if (!seatCount || seatCount <= 0) return null;
  const { w: chairW, h: chairH, gap: gapPx } = chairSize(Math.min(width, height));
  const sides = [
    { len: width, dir: "top" as const },
    { len: height, dir: "right" as const },
    { len: width, dir: "bottom" as const },
    { len: height, dir: "left" as const },
  ];
  const perimeter = 2 * (width + height);
  const raw = sides.map((s) => (seatCount * s.len) / perimeter);
  const counts = raw.map(Math.floor);
  const remainder = seatCount - counts.reduce((a, b) => a + b, 0);
  const byFraction = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < remainder; k++) counts[byFraction[k].i]++;

  const chairs: React.ReactNode[] = [];
  let key = 0;
  sides.forEach((side, sideIdx) => {
    const n = counts[sideIdx];
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n;
      let cx: number;
      let cy: number;
      let angleDeg: number;
      if (side.dir === "top") {
        cx = x + t * width;
        cy = y - gapPx - chairH / 2;
        angleDeg = 0;
      } else if (side.dir === "bottom") {
        cx = x + t * width;
        cy = y + height + gapPx + chairH / 2;
        angleDeg = 0;
      } else if (side.dir === "left") {
        cx = x - gapPx - chairH / 2;
        cy = y + t * height;
        angleDeg = 90;
      } else {
        cx = x + width + gapPx + chairH / 2;
        cy = y + t * height;
        angleDeg = 90;
      }
      chairs.push(chairRect(key, cx, cy, chairW, chairH, angleDeg, color, numbered ? key + 1 : undefined));
      key++;
    }
  });
  return chairs;
}

function boxesOverlap(a: LiveGeometry, b: LiveGeometry): boolean {
  return (
    a.x_cm < b.x_cm + b.width_cm &&
    a.x_cm + a.width_cm > b.x_cm &&
    a.y_cm < b.y_cm + b.height_cm &&
    a.y_cm + a.height_cm > b.y_cm
  );
}

function findOverlappingIds(geometries: (LiveGeometry & { id: string })[]): Set<string> {
  const overlapping = new Set<string>();
  for (let i = 0; i < geometries.length; i++) {
    for (let j = i + 1; j < geometries.length; j++) {
      if (boxesOverlap(geometries[i], geometries[j])) {
        overlapping.add(geometries[i].id);
        overlapping.add(geometries[j].id);
      }
    }
  }
  return overlapping;
}

export function FloorPlanCanvas({
  widthCm,
  heightCm,
  elements,
  selectedElementId,
  onSelect,
  onMoveEnd,
  onResizeEnd,
  onRotateEnd,
  onDelete,
  mode = "edit",
  selectedIds,
  onToggleSelect,
  groups = [],
  zoom = 1,
  parentScale = 1,
  watermarkUrl = null,
  selectionTone = "dark",
}: {
  widthCm: number;
  heightCm: number;
  elements: CanvasElement[];
  selectedElementId?: string | null;
  onSelect: (id: string | null) => void;
  onMoveEnd: (id: string, xCm: number, yCm: number) => void;
  onResizeEnd: (id: string, widthCm: number, heightCm: number) => void;
  onRotateEnd: (id: string, rotationDeg: number) => void;
  onDelete: (id: string) => void;
  mode?: "edit" | "select";
  selectedIds?: string[];
  onToggleSelect?: (id: string) => void;
  groups?: CanvasGroup[];
  /** Display scale (B4 zoom buttons); geometry stays in centimetres. */
  zoom?: number;
  /** The CSS scale a parent puts on the whole canvas. Nothing is drawn with it;
   * it only turns pointer distances on screen into centimetres. */
  parentScale?: number;
  /** Project C: the venue's own logo, faint behind the floor plan. */
  watermarkUrl?: string | null;
  /** Outline of the selected element: near-black (venue) or gold (couple). */
  selectionTone?: "dark" | "gold";
}) {
  const selectedStroke = selectionTone === "gold" ? "#c9a24a" : "#171717";
  const pxPerCm = PX_PER_CM * zoom;
  const screenPxPerCm = pxPerCm * parentScale;

  // Touch: the svg is touch-none (drags need every pointer move), so a finger
  // on the empty floor pans instead — the plan's scroll box sideways, the
  // page up and down.
  const panRef = useRef<{ pointerId: number; x: number; y: number; scroller: HTMLElement | null } | null>(null);
  useEffect(() => {
    function move(e: PointerEvent) {
      const pan = panRef.current;
      if (!pan || pan.pointerId !== e.pointerId) return;
      const dx = e.clientX - pan.x;
      const dy = e.clientY - pan.y;
      if (pan.scroller) pan.scroller.scrollLeft -= dx;
      if (dy) window.scrollBy(0, -dy);
      pan.x = e.clientX;
      pan.y = e.clientY;
    }
    function end(e: PointerEvent) {
      if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, []);

  function scrollParent(el: HTMLElement | null): HTMLElement | null {
    for (let node = el; node; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowX;
      if (overflow === "auto" || overflow === "scroll") return node;
    }
    return null;
  }
  const canvasRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<DragInfo | null>(null);
  const liveGeometryRef = useRef<LiveGeometry | null>(null);
  const [liveGeometry, setLiveGeometry] = useState<LiveGeometry | null>(null);
  const liveRotationRef = useRef<LiveRotation | null>(null);
  const [liveRotation, setLiveRotation] = useState<LiveRotation | null>(null);

  useEffect(() => {
    function handlePointerMove(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const el = elements.find((candidate) => candidate.id === drag.id);
      if (!el) return;

      if (drag.mode === "rotate") {
        const currentAngleDeg =
          (Math.atan2(e.clientY - drag.centerPageY!, e.clientX - drag.centerPageX!) * 180) / Math.PI;
        const deltaDeg = currentAngleDeg - drag.startAngleDeg!;
        const rotationDeg = Math.round((((drag.origRotationDeg! + deltaDeg) % 360) + 360) % 360);
        const nextRotation: LiveRotation = { id: drag.id, deg: rotationDeg };
        liveRotationRef.current = nextRotation;
        setLiveRotation(nextRotation);
        return;
      }

      const dxCm = (e.clientX - drag.startClientX) / screenPxPerCm;
      const dyCm = (e.clientY - drag.startClientY) / screenPxPerCm;

      let next: LiveGeometry;
      if (drag.mode === "move") {
        const maxXCm = Math.max(0, widthCm - el.width_cm);
        const maxYCm = Math.max(0, heightCm - el.height_cm);
        const x_cm = Math.max(0, Math.min(drag.origXCm + dxCm, maxXCm));
        const y_cm = Math.max(0, Math.min(drag.origYCm + dyCm, maxYCm));
        next = { id: drag.id, x_cm, y_cm, width_cm: el.width_cm, height_cm: el.height_cm };
      } else {
        const maxWidthCm = Math.max(MIN_SIZE_CM, widthCm - el.x_cm);
        const maxHeightCm = Math.max(MIN_SIZE_CM, heightCm - el.y_cm);
        const width_cm = Math.max(MIN_SIZE_CM, Math.min(drag.origWidthCm + dxCm, maxWidthCm));
        const height_cm = Math.max(MIN_SIZE_CM, Math.min(drag.origHeightCm + dyCm, maxHeightCm));
        next = { id: drag.id, x_cm: el.x_cm, y_cm: el.y_cm, width_cm, height_cm };
      }
      liveGeometryRef.current = next;
      setLiveGeometry(next);
    }

    function handlePointerUp(e: PointerEvent) {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (drag.mode === "rotate") {
        const current = liveRotationRef.current;
        if (current && current.id === drag.id) {
          onRotateEnd(drag.id, current.deg);
        }
        liveRotationRef.current = null;
        setLiveRotation(null);
        dragRef.current = null;
        return;
      }
      const current = liveGeometryRef.current;
      if (current && current.id === drag.id) {
        if (drag.mode === "move") {
          onMoveEnd(drag.id, current.x_cm, current.y_cm);
        } else {
          onResizeEnd(drag.id, current.width_cm, current.height_cm);
        }
      }
      liveGeometryRef.current = null;
      setLiveGeometry(null);
      dragRef.current = null;
    }

    // The system took the touch away (a gesture, a call): back to where it was, nothing saved.
    function handlePointerCancel(e: PointerEvent) {
      if (dragRef.current?.pointerId !== e.pointerId) return;
      dragRef.current = null;
      liveGeometryRef.current = null;
      setLiveGeometry(null);
      liveRotationRef.current = null;
      setLiveRotation(null);
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
    };
  }, [elements, widthCm, heightCm, onMoveEnd, onResizeEnd, onRotateEnd, screenPxPerCm]);

  // A second finger (or a palm) while the first one drags. A primary pointer is
  // never one: it starts over, so a drag whose end got lost cannot block the plan.
  function isExtraTouch(e: React.PointerEvent): boolean {
    return dragRef.current !== null && !e.isPrimary;
  }

  function startMove(el: CanvasElement, e: React.PointerEvent) {
    e.stopPropagation();
    if (isExtraTouch(e)) return;
    onSelect(el.id);
    if (el.locked) return;
    dragRef.current = {
      mode: "move",
      id: el.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origXCm: el.x_cm,
      origYCm: el.y_cm,
      origWidthCm: el.width_cm,
      origHeightCm: el.height_cm,
    };
  }

  function startResize(el: CanvasElement, e: React.PointerEvent) {
    e.stopPropagation();
    if (isExtraTouch(e)) return;
    onSelect(el.id);
    dragRef.current = {
      mode: "resize",
      id: el.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origXCm: el.x_cm,
      origYCm: el.y_cm,
      origWidthCm: el.width_cm,
      origHeightCm: el.height_cm,
    };
  }

  function startSelect(el: CanvasElement, e: React.PointerEvent) {
    e.stopPropagation();
    if (el.locked) return;
    onToggleSelect?.(el.id);
  }

  function startRotate(el: CanvasElement, e: React.PointerEvent) {
    e.stopPropagation();
    if (isExtraTouch(e)) return;
    onSelect(el.id);
    if (el.locked) return;
    const svgRect = canvasRef.current?.getBoundingClientRect();
    if (!svgRect) return;
    const centerPageX = svgRect.left + (el.x_cm + el.width_cm / 2) * screenPxPerCm;
    const centerPageY = svgRect.top + (el.y_cm + el.height_cm / 2) * screenPxPerCm;
    const startAngleDeg = (Math.atan2(e.clientY - centerPageY, e.clientX - centerPageX) * 180) / Math.PI;
    dragRef.current = {
      mode: "rotate",
      id: el.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origXCm: el.x_cm,
      origYCm: el.y_cm,
      origWidthCm: el.width_cm,
      origHeightCm: el.height_cm,
      centerPageX,
      centerPageY,
      startAngleDeg,
      origRotationDeg: el.rotationDeg ?? 0,
    };
  }

  const gridStepPx = 50 * pxPerCm;

  const resolvedGeometries = elements.map((el) =>
    liveGeometry && liveGeometry.id === el.id ? liveGeometry : el
  );
  const overlappingIds = findOverlappingIds(resolvedGeometries);

  return (
    <svg
      ref={canvasRef}
      data-testid="floor-plan-canvas"
      width={widthCm * pxPerCm}
      height={heightCm * pxPerCm}
      onPointerDown={(e) => {
        if (isExtraTouch(e) || (panRef.current && !e.isPrimary)) return;
        if (mode === "edit") onSelect(null);
        // Only the bare floor pans; elements stop propagation themselves.
        panRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, scroller: scrollParent(canvasRef.current?.parentElement ?? null) };
      }}
      // touch-none: on touch/tablet, pointer events drive drags; the browser must not pan.
      className="touch-none rounded-xl border border-[#e8ddc3] bg-[#faf7f0]"
    >
      <defs>
        <pattern id="floor-plan-wood" width={120} height={40} patternUnits="userSpaceOnUse">
          <rect width={120} height={40} fill="#f7ecd8" />
          <rect width={120} height={40} fill="none" stroke="#ecdcbb" strokeWidth={1} />
          <line x1={40} y1={0} x2={40} y2={40} stroke="#efe0c2" strokeWidth={0.75} />
          <line x1={80} y1={0} x2={80} y2={40} stroke="#efe0c2" strokeWidth={0.75} />
        </pattern>
        <pattern id="floor-plan-grid" width={gridStepPx} height={gridStepPx} patternUnits="userSpaceOnUse">
          <path d={`M ${gridStepPx} 0 L 0 0 0 ${gridStepPx}`} fill="none" stroke="#2e2617" strokeWidth={0.5} strokeOpacity={0.05} />
        </pattern>
        <filter id="floor-plan-shadow" x="-40%" y="-40%" width="180%" height="180%">
          <feDropShadow dx="0" dy="1" stdDeviation="1" floodColor="#2e2617" floodOpacity="0.12" />
        </filter>
      </defs>
      <rect width="100%" height="100%" fill="url(#floor-plan-wood)" pointerEvents="none" />
      <rect width="100%" height="100%" fill="url(#floor-plan-grid)" pointerEvents="none" />
      <rect
        x={3}
        y={3}
        width={Math.max(0, widthCm * pxPerCm - 6)}
        height={Math.max(0, heightCm * pxPerCm - 6)}
        fill="none"
        stroke="#c9992f"
        strokeWidth={1.5}
        strokeOpacity={0.4}
        rx={8}
        pointerEvents="none"
      />
      {watermarkUrl ? (
        <image
          data-testid="floor-plan-watermark"
          href={watermarkUrl}
          x="25%"
          y="25%"
          width="50%"
          height="50%"
          preserveAspectRatio="xMidYMid meet"
          opacity={0.1}
          pointerEvents="none"
        />
      ) : null}

      {groups.map((g) => (
        <g key={g.id} data-testid={`floor-plan-group-${g.id}`} pointerEvents="none">
          <rect
            x={(g.x_cm - GROUP_PAD_CM) * pxPerCm}
            y={(g.y_cm - GROUP_PAD_CM) * pxPerCm}
            width={(g.width_cm + 2 * GROUP_PAD_CM) * pxPerCm}
            height={(g.height_cm + 2 * GROUP_PAD_CM) * pxPerCm}
            rx={8}
            fill="rgba(184,145,58,0.06)"
            stroke="#B8913A"
            strokeWidth={1.5}
            strokeDasharray="6 4"
          />
          <text x={(g.x_cm - GROUP_PAD_CM) * pxPerCm + 4} y={(g.y_cm - GROUP_PAD_CM) * pxPerCm - 4} fontSize={10} fill="#8a6a22">
            {g.label}
          </text>
        </g>
      ))}

      {elements.map((el) => {
        const geometry: LiveGeometry = liveGeometry && liveGeometry.id === el.id ? liveGeometry : el;
        const isSelected = mode === "select" ? (selectedIds ?? []).includes(el.id) : el.id === selectedElementId;
        const isOverlapping = overlappingIds.has(el.id);
        const centerX = (geometry.x_cm + geometry.width_cm / 2) * pxPerCm;
        const centerY = (geometry.y_cm + geometry.height_cm / 2) * pxPerCm;
        const rotationDeg = liveRotation && liveRotation.id === el.id ? liveRotation.deg : el.rotationDeg ?? 0;
        const labelLines = el.label ? wrapLabel(el.label, geometry.width_cm * pxPerCm - 6, 11) : [];
        const shapeProps = {
          "data-testid": `floor-plan-element-${el.id}`,
          onPointerDown: (e: React.PointerEvent) => (mode === "select" ? startSelect(el, e) : startMove(el, e)),
          "data-highlighted": el.highlighted ? "true" : undefined,
          "data-occupancy": el.occupancy,
          fill: el.color,
          stroke: isOverlapping ? "#dc2626" : el.highlighted ? "#B8913A" : isSelected ? selectedStroke : el.seatCount ? "#ffffff" : "none",
          strokeWidth: isOverlapping || el.highlighted ? 3 : isSelected ? (selectionTone === "gold" ? 4 : 2) : el.seatCount ? 3 : 0,
          strokeDasharray: isOverlapping ? "4 2" : undefined,
          style: { cursor: el.locked ? "default" : mode === "select" ? "pointer" : "grab" },
          filter: "url(#floor-plan-shadow)",
        };
        const radiusPx = (geometry.width_cm / 2) * pxPerCm;
        // The chairs are part of the table: a press on one selects or drags it too.
        const chairProps = { onPointerDown: shapeProps.onPointerDown, style: shapeProps.style };
        const chairs = el.seatCount ? chairSize(el.shape === "circle" ? radiusPx : Math.min(geometry.width_cm, geometry.height_cm) * pxPerCm) : null;
        // The size label goes below the chairs, not over them.
        const sizeLabelGap = chairs ? chairs.gap + chairs.h + 12 : 12;
        const numberFontSize = Math.min(20, Math.max(12, radiusPx * 0.5));

        return (
          <g
            key={el.id}
            data-testid={`floor-plan-rotation-group-${el.id}`}
            transform={rotationDeg ? `rotate(${rotationDeg} ${centerX} ${centerY})` : undefined}
          >
            {el.shape === "circle" ? (
              <>
                {el.seatCount ? <g {...chairProps}>{renderChairsCircle(centerX, centerY, radiusPx, el.seatCount, el.color, isSelected)}</g> : null}
                <circle cx={centerX} cy={centerY} r={radiusPx} {...shapeProps} />
              </>
            ) : (
              <>
                {el.seatCount ? (
                  <g {...chairProps}>
                    {renderChairsRect(
                      geometry.x_cm * pxPerCm,
                      geometry.y_cm * pxPerCm,
                      geometry.width_cm * pxPerCm,
                      geometry.height_cm * pxPerCm,
                      el.seatCount,
                      el.color,
                      isSelected,
                    )}
                  </g>
                ) : null}
                <rect
                  x={geometry.x_cm * pxPerCm}
                  y={geometry.y_cm * pxPerCm}
                  width={geometry.width_cm * pxPerCm}
                  height={geometry.height_cm * pxPerCm}
                  rx={Math.min(6, Math.min(geometry.width_cm, geometry.height_cm) * pxPerCm * 0.08)}
                  {...shapeProps}
                />
              </>
            )}
            {labelLines.length === 1 ? (
              <text
                x={centerX}
                y={centerY}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={/^\d+$/.test(labelLines[0]) ? numberFontSize : 11}
                fontWeight={/^\d+$/.test(labelLines[0]) ? 700 : 600}
                fill="#ffffff"
                pointerEvents="none"
              >
                {labelLines[0]}
              </text>
            ) : labelLines.length > 1 ? (
              <text x={centerX} y={centerY} textAnchor="middle" dominantBaseline="middle" fontSize={11} fontWeight={600} fill="#ffffff" pointerEvents="none">
                {labelLines.map((line, i) => (
                  <tspan key={i} x={centerX} dy={i === 0 ? -((labelLines.length - 1) * LABEL_LINE_HEIGHT_PX) / 2 : LABEL_LINE_HEIGHT_PX}>
                    {line}
                  </tspan>
                ))}
              </text>
            ) : null}
            {el.badge ? (
              <text
                x={centerX}
                y={centerY + 13 + (labelLines.length > 1 ? LABEL_LINE_HEIGHT_PX : 0)}
                textAnchor="middle"
                dominantBaseline="middle"
                fontSize={10}
                fontWeight={600}
                fill="#ffffff"
                pointerEvents="none"
              >
                {el.badge}
              </text>
            ) : null}
            {mode === "edit" && isSelected && !el.locked ? (
              <>
                <line
                  x1={centerX}
                  y1={geometry.y_cm * pxPerCm}
                  x2={centerX}
                  y2={geometry.y_cm * pxPerCm - 16}
                  stroke="#171717"
                  strokeWidth={1}
                />
                <circle
                  data-testid={`floor-plan-rotate-${el.id}`}
                  cx={centerX}
                  cy={geometry.y_cm * pxPerCm - 20}
                  r={6}
                  fill="#ffffff"
                  stroke="#171717"
                  strokeWidth={1.5}
                  style={{ cursor: "grab" }}
                  onPointerDown={(e) => startRotate(el, e)}
                />
                <rect
                  data-testid={`floor-plan-resize-${el.id}`}
                  x={geometry.x_cm * pxPerCm + geometry.width_cm * pxPerCm - 8}
                  y={geometry.y_cm * pxPerCm + geometry.height_cm * pxPerCm - 8}
                  width={12}
                  height={12}
                  fill="#ffffff"
                  stroke="#171717"
                  strokeWidth={1.5}
                  style={{ cursor: "nwse-resize" }}
                  onPointerDown={(e) => startResize(el, e)}
                />
                <text
                  data-testid={`floor-plan-size-${el.id}`}
                  x={centerX}
                  y={geometry.y_cm * pxPerCm + geometry.height_cm * pxPerCm + sizeLabelGap}
                  textAnchor="middle"
                  fontSize={9}
                  fill="#6b7280"
                  pointerEvents="none"
                >
                  {(geometry.width_cm / 100).toFixed(2)}×{(geometry.height_cm / 100).toFixed(2)} m
                  {rotationDeg ? `, ${rotationDeg}°` : ""}
                </text>
                <circle
                  data-testid={`floor-plan-delete-${el.id}`}
                  cx={geometry.x_cm * pxPerCm - 2}
                  cy={geometry.y_cm * pxPerCm - 2}
                  r={7}
                  fill="#c0392b"
                  style={{ cursor: "pointer" }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    if (isExtraTouch(e)) return;
                    onDelete(el.id);
                  }}
                />
                <text
                  x={geometry.x_cm * pxPerCm - 2}
                  y={geometry.y_cm * pxPerCm - 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={9}
                  fill="#ffffff"
                  pointerEvents="none"
                >
                  ×
                </text>
              </>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
