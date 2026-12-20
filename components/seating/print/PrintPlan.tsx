import "./print.css";
import { printContentBox, printScale, printTextSize, type PrintItem, type PrintRoom } from "@/lib/seating/print";
import { PrintBar } from "./PrintBar";

const GOLD = "#B8913A";
const INK = "#5B4A3A";
/** Project C: the printed plan's real selling point — which table needs a different dish. */
const MENU_NOTE_COLOR = "#B13A3A";

function Item({ item, scale }: { item: PrintItem; scale: number }) {
  const cx = item.x + item.w / 2;
  const cy = item.y + item.h / 2;
  const transform = item.rotation ? `rotate(${item.rotation} ${cx} ${cy})` : undefined;
  const stroke = 3 * scale;

  if (item.kind === "floor") {
    return (
      <g transform={transform}>
        <ellipse cx={cx} cy={cy} rx={item.w / 2} ry={item.h / 2} fill="none" stroke={GOLD} strokeWidth={stroke * 2.5} />
        <ellipse cx={cx} cy={cy} rx={item.w / 2 - stroke * 5} ry={item.h / 2 - stroke * 5} fill="none" stroke={GOLD} strokeWidth={stroke} />
      </g>
    );
  }

  if (item.kind === "pillar") {
    return <rect x={item.x} y={item.y} width={item.w} height={item.h} fill="#D8D0C2" transform={transform} />;
  }

  const fontSize = printTextSize(item, scale);
  const text = (
    <text
      x={cx}
      y={cy}
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={fontSize}
      fill={INK}
      className={item.kind === "table" ? "s3-print-num" : undefined}
      writingMode={item.vertical ? "vertical-rl" : undefined}
    >
      {item.text}
    </text>
  );

  const menuNote = item.menuNote ? (
    <text x={cx} y={item.y + item.h + stroke * 7} textAnchor="middle" fontSize={Math.min(item.w, item.h) * 0.16} fill={MENU_NOTE_COLOR}>
      {item.menuNote}
    </text>
  ) : null;

  if (item.shape === "circle") {
    return (
      <g transform={transform}>
        <ellipse cx={cx} cy={cy} rx={item.w / 2} ry={item.h / 2} fill="#FFFDF8" stroke={GOLD} strokeWidth={stroke} />
        {text}
        {menuNote}
      </g>
    );
  }
  return (
    <g transform={transform}>
      <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={item.kind === "named-table" ? item.h / 3 : 4 * scale} fill="#FFFDF8" stroke={item.kind === "zone" ? "#C7B79C" : GOLD} strokeWidth={stroke} />
      {item.kind === "named-table" ? (
        <rect
          x={item.x + stroke * 3}
          y={item.y + stroke * 3}
          width={Math.max(0, item.w - stroke * 6)}
          height={Math.max(0, item.h - stroke * 6)}
          rx={item.h / 4}
          fill="none"
          stroke={GOLD}
          strokeWidth={stroke / 2}
        />
      ) : null}
      {text}
      {menuNote}
    </g>
  );
}

/** One hall drawn as an SVG, the part of it that has something in it. Shared by the printed plan and the kitchen sheet's sketch. */
export function PrintRoomSvg({ room, testId = "print-plan-svg", className = "s3-print-svg" }: { room: PrintRoom; testId?: string; className?: string }) {
  const box = printContentBox(room);
  const scale = printScale(box);
  const pad = 40 * scale;
  return (
    <svg
      data-testid={testId}
      className={className}
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      preserveAspectRatio="xMidYMid meet"
      fontFamily="inherit"
    >
      <rect x={box.x + pad / 2} y={box.y + pad / 2} width={box.w - pad} height={box.h - pad} fill="none" stroke={GOLD} strokeWidth={4 * scale} />
      <rect x={box.x + pad} y={box.y + pad} width={box.w - 2 * pad} height={box.h - 2 * pad} fill="none" stroke={GOLD} strokeWidth={1.5 * scale} />
      {room.items.map((item) => (
        <Item key={item.id} item={item} scale={scale} />
      ))}
    </svg>
  );
}

/**
 * The printable seating plan (B7): one white A4 landscape page per hall, the
 * plan in a cream frame, the hall's facts on top, a key and the venue's logo
 * at the bottom.
 */
export function PrintPlan({
  title,
  subtitle,
  logoUrl,
  rooms,
  fontClassName,
  backHref,
}: {
  title: string;
  subtitle: string;
  logoUrl: string | null;
  rooms: PrintRoom[];
  fontClassName?: string;
  backHref?: string;
}) {
  return (
    <div className={`s3-print-root ${fontClassName ?? ""}`}>
      <PrintBar title="План на салата за печатење" text="Еден лист А4, легнат. Во прозорецот за печатење вклучете „Background graphics“." backHref={backHref} />
      {rooms.map((room) => (
        <section key={room.id} className="s3-print-page is-plan" aria-label={`План на сала ${room.name}`}>
          <header className="s3-print-head">
            <div>
              <h1 className="s3-print-title">{title}</h1>
              <span className="s3-print-sub">{subtitle}</span>
            </div>
            <dl className="s3-print-facts">
              {title !== room.name ? (
                <div>
                  <dt>Сала</dt>
                  <dd>{room.name}</dd>
                </div>
              ) : null}
              <div>
                <dt>Димензии</dt>
                <dd>{`${room.widthCm / 100} × ${room.heightCm / 100} м`}</dd>
              </div>
              <div>
                <dt>Маси</dt>
                <dd>{room.items.filter((i) => i.kind === "table" || i.kind === "named-table").length}</dd>
              </div>
            </dl>
          </header>
          <div className="s3-print-frame">
            <PrintRoomSvg room={room} />
          </div>
          <footer className="s3-print-foot">
            <ul className="s3-print-key">
              <li>
                <i className="is-table" /> Маса за гости
              </li>
              {room.items.some((i) => i.kind === "named-table") ? (
                <li>
                  <i className="is-named" /> Посебна маса
                </li>
              ) : null}
              {room.items.some((i) => i.kind === "floor") ? (
                <li>
                  <i className="is-floor" /> Танц подиум
                </li>
              ) : null}
              {room.items.some((i) => i.menuNote) ? <li className="is-menu">Црвено: друго мени на масата</li> : null}
            </ul>
            {/* eslint-disable-next-line @next/next/no-img-element -- venue logo from public storage */}
            {logoUrl ? <img className="s3-print-logo" src={logoUrl} alt="Лого на локалот" /> : null}
          </footer>
        </section>
      ))}
    </div>
  );
}
