"use client";

// The ornaments of the six designs, all drawn from the same two things: a stem
// with leaves along a curve, and a five-petal bloom.

type Point = readonly [number, number];
const f = (n: number) => Math.round(n * 100) / 100;

/** A stem from `from` to `to`, bent towards `via`, with leaves on both sides that get smaller to the tip. */
function Spray({ from, via, to, color, leaves = 7, size = 15, round = false }: { from: Point; via: Point; to: Point; color: string; leaves?: number; size?: number; round?: boolean }) {
  const at = (t: number): Point => [
    (1 - t) ** 2 * from[0] + 2 * (1 - t) * t * via[0] + t * t * to[0],
    (1 - t) ** 2 * from[1] + 2 * (1 - t) * t * via[1] + t * t * to[1],
  ];
  const angle = (t: number) =>
    (Math.atan2(2 * (1 - t) * (via[1] - from[1]) + 2 * t * (to[1] - via[1]), 2 * (1 - t) * (via[0] - from[0]) + 2 * t * (to[0] - via[0])) * 180) / Math.PI;
  const leaf = (t: number, turn: number, key: number) => {
    const [x, y] = at(t);
    const l = size * (1 - 0.45 * t);
    const w = l * 0.3;
    return (
      <g key={key} transform={`translate(${f(x)} ${f(y)}) rotate(${f(angle(t) + turn)})`}>
        {round ? (
          <ellipse cx={f(l * 0.55)} cy="0" rx={f(l * 0.45)} ry={f(l * 0.36)} fill={color} fillOpacity="0.28" stroke={color} strokeWidth="0.7" />
        ) : (
          <path d={`M0 0C${f(l * 0.3)} ${f(-w)} ${f(l * 0.75)} ${f(-w)} ${f(l)} 0C${f(l * 0.75)} ${f(w)} ${f(l * 0.3)} ${f(w)} 0 0Z`} fill={color} fillOpacity="0.34" stroke={color} strokeWidth="0.6" />
        )}
      </g>
    );
  };
  return (
    <g>
      <path d={`M${from[0]} ${from[1]}Q${via[0]} ${via[1]} ${to[0]} ${to[1]}`} stroke={color} strokeWidth="0.9" strokeLinecap="round" />
      {Array.from({ length: leaves }, (_, i) => leaf((i + 1) / (leaves + 1), i % 2 ? 42 : -42, i))}
      {leaf(1, 0, leaves)}
    </g>
  );
}

function Bloom({ x, y, r, color }: { x: number; y: number; r: number; color: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {[0, 72, 144, 216, 288].map((turn) => (
        <ellipse key={turn} cx="0" cy={f(-r * 0.56)} rx={f(r * 0.4)} ry={f(r * 0.52)} transform={`rotate(${turn})`} fill={color} fillOpacity="0.3" stroke={color} strokeWidth="0.8" />
      ))}
      <circle r={f(r * 0.2)} fill={color} />
    </g>
  );
}

const mirrored = (flip?: boolean) => ({ flex: "none", transform: flip ? "scaleX(-1)" : undefined }) as const;

/** Two leafy stems leaving a bloom in the corner. */
export function FloralCorner({ color, flip = false, size = 96 }: { color: string; flip?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 118 118" fill="none" aria-hidden style={mirrored(flip)}>
      <Spray from={[22, 20]} via={[62, 4]} to={[104, 20]} color={color} />
      <Spray from={[20, 22]} via={[4, 62]} to={[20, 104]} color={color} />
      <Bloom x={22} y={22} r={17} color={color} />
      <Bloom x={46} y={34} r={8} color={color} />
    </svg>
  );
}

/** A bloom with a stem to each side: the closing ornament of the card. */
export function FloralSprig({ color, size = 200 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size * 0.22} viewBox="0 0 200 44" fill="none" aria-hidden>
      <Spray from={[88, 22]} via={[54, 34]} to={[16, 20]} color={color} size={13} />
      <Spray from={[112, 22]} via={[146, 34]} to={[184, 20]} color={color} size={13} />
      <Bloom x={100} y={22} r={14} color={color} />
    </svg>
  );
}

/** Two laurel branches meeting at the bottom. */
export function Laurel({ color, size = 120 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size * 0.62} viewBox="0 0 120 74" fill="none" aria-hidden>
      <Spray from={[58, 66]} via={[16, 58]} to={[20, 12]} color={color} leaves={9} size={14} />
      <Spray from={[62, 66]} via={[104, 58]} to={[100, 12]} color={color} leaves={9} size={14} />
      <circle cx="60" cy="66" r="2.6" fill={color} />
    </svg>
  );
}

/** A corner bracket with a small diamond, as on an engraved card. */
export function GoldFrameCorner({ color, flip = false, size = 56 }: { color: string; flip?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56" fill="none" aria-hidden style={mirrored(flip)}>
      <path d="M2 54V2h52" stroke={color} strokeWidth="1.2" />
      <path d="M9 38V9h29" stroke={color} strokeWidth="0.7" />
      <path d="M9 24C18 24 24 18 24 9" stroke={color} strokeWidth="0.9" />
      <rect x="14" y="14" width="4.5" height="4.5" transform="rotate(45 16.25 16.25)" fill={color} />
      <circle cx="2" cy="54" r="1.6" fill={color} />
      <circle cx="54" cy="2" r="1.6" fill={color} />
    </svg>
  );
}

/** A single thin rule: all the ornament "Класичен минималист" has. */
export function MinimalRule({ color }: { color: string }) {
  return <div style={{ width: 64, height: 1, background: color, margin: "0 auto" }} />;
}

/** Soft washes of paint behind the top of the page; the caller positions nothing. */
export function WatercolorWash({ color }: { color: string }) {
  return (
    <svg width="100%" height="520" viewBox="0 0 520 520" preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden style={{ position: "absolute", top: 0, left: 0, opacity: 0.42, filter: "blur(26px)", pointerEvents: "none" }}>
      <ellipse cx="70" cy="70" rx="150" ry="100" fill={color} opacity="0.5" />
      <ellipse cx="450" cy="130" rx="130" ry="150" fill={color} opacity="0.34" />
      <ellipse cx="270" cy="10" rx="160" ry="70" fill={color} opacity="0.3" />
      <ellipse cx="60" cy="400" rx="90" ry="120" fill={color} opacity="0.18" />
    </svg>
  );
}

/** Round eucalyptus leaves: the rustic design's corner. */
export function RusticSprig({ color, flip = false, size = 96 }: { color: string; flip?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 118 118" fill="none" aria-hidden style={mirrored(flip)}>
      <Spray from={[12, 12]} via={[64, 8]} to={[104, 30]} color={color} leaves={8} size={17} round />
      <Spray from={[12, 12]} via={[8, 64]} to={[30, 104]} color={color} leaves={8} size={17} round />
      <circle cx="12" cy="12" r="3" fill={color} />
    </svg>
  );
}

/** The rustic closing ornament: the same leaves, lying down. */
export function RusticBranch({ color, size = 180 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size * 0.24} viewBox="0 0 180 44" fill="none" aria-hidden>
      <Spray from={[90, 22]} via={[56, 32]} to={[18, 20]} color={color} size={15} round />
      <Spray from={[90, 22]} via={[124, 32]} to={[162, 20]} color={color} size={15} round />
      <circle cx="90" cy="22" r="3" fill={color} />
    </svg>
  );
}

/** Between the parts of the page: a line, a diamond, a line. */
export function Divider({ color }: { color: string }) {
  return (
    <svg width="132" height="9" viewBox="0 0 132 9" fill="none" aria-hidden style={{ display: "block", margin: "0 auto 18px" }}>
      <path d="M0 4.5h54M78 4.5h54" stroke={color} strokeWidth="1" />
      <rect x="63" y="1.5" width="6" height="6" transform="rotate(45 66 4.5)" fill={color} />
    </svg>
  );
}
