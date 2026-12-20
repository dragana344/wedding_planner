import "./print.css";
import { PrintBar } from "./PrintBar";

export interface QrCard {
  id: string;
  title: string;
  room: string;
  /** Inline SVG from lib/seating/qr.ts (generated on the server from our own URL). */
  svg: string;
}

const PER_PAGE = 6;

/** QR cards for the tables (B7): what they are for and how to place them (screen only), then six per A4 portrait page. */
export function TableQrCards({
  title,
  hint,
  cards,
  fontClassName,
  backHref,
}: {
  title: string;
  hint: string;
  cards: QrCard[];
  fontClassName?: string;
  backHref?: string;
}) {
  const pages: QrCard[][] = [];
  for (let i = 0; i < cards.length; i += PER_PAGE) pages.push(cards.slice(i, i + PER_PAGE));

  return (
    <div className={`s3-print-root ${fontClassName ?? ""}`}>
      <PrintBar
        title="По една картичка за секоја маса"
        text="Гостинот го скенира кодот со телефон и гледа каде седи и која е програмата."
        backHref={backHref}
      />
      <ol className="s3-steps" aria-label="Како се поставуваат">
        <li>
          <b>Испечатете</b>
          <span>На дебела хартија (200-300 g/m²), А4 исправено, со вклучени позадински бои.</span>
        </li>
        <li>
          <b>Исечете</b>
          <span>По надворешната рамка, шест картички од еден лист.</span>
        </li>
        <li>
          <b>Ставете на маса</b>
          <span>Секоја на масата со истиот број. Проверете еден код со телефон пред да дојдат гостите.</span>
        </li>
      </ol>
      {pages.map((page, n) => (
        <section key={n} className="s3-print-page is-cards" aria-label={`QR картички ${n + 1}`}>
          <div className="s3-qr-grid">
            {page.map((card) => (
              <figure key={card.id} className="s3-qr-card">
                <span className="s3-qr-names">{title}</span>
                <span className={`s3-qr-title${card.title.length > 14 ? " is-long" : ""}`}>{card.title}</span>
                {/* Our own server-generated SVG (qrcode lib), never user content. */}
                <span className="s3-qr-code" aria-hidden="true" dangerouslySetInnerHTML={{ __html: card.svg }} />
                <figcaption className="s3-qr-hint">{hint}</figcaption>
                <span className="s3-qr-meta">{card.room}</span>
              </figure>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
