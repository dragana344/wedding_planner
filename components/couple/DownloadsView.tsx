import { formatVenueDatePadded } from "@/lib/date";
import { partHref } from "@/lib/media/download-pin";

// "Преземи ја вашата свадба" (group A task 7): the couple's whole event to keep
// on their computer — the wedding book, the spreadsheets and every photo and
// video. Plain links (GET), so it works in the read-only period and after a
// downgrade. No client state: rendered on the server.

export type DownloadsMedia = {
  /** When the page rendered: every part is planned from the files added before it (lib/media/download-pin.ts). */
  before: string;
  /** Size of each ZIP part in bytes, in order. */
  parts: number[];
  albumCount: number;
  greetingVideoCount: number;
  hasInvitationPhoto: boolean;
};

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

const text = { margin: 0, fontSize: "var(--fs-md)", lineHeight: 1.55, color: "var(--muted)" };

export function DownloadsView({ isWedding, accessEnd, media }: { isWedding: boolean; /** Set during the read-only period: the day access ends. */ accessEnd: string | null; media: DownloadsMedia }) {
  const bookName = isWedding ? "Свадбена книга" : "Спомен-книга";
  const mediaSummary = [
    media.albumCount > 0 ? count(media.albumCount, "фотографија или видео од гостите", "фотографии и видеа од гостите") : null,
    media.greetingVideoCount > 0 ? count(media.greetingVideoCount, "видео честитка", "видео честитки") : null,
    media.hasInvitationPhoto ? "фотографијата од поканата" : null,
  ].filter(Boolean);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {accessEnd ? (
        <p style={{ ...text, color: "var(--ink)", fontSize: "var(--fs-md)" }}>
          <b>Достапно до {formatVenueDatePadded(accessEnd)}</b> - потоа се брише.
        </p>
      ) : null}

      <section className="cs-card dl-list" aria-label="Преземања">
        <div className="dl-row">
          <div>
            <h2 id="dl-book">{bookName}</h2>
            <p>Сè од настанот, уредено како книга за печатење (PDF).</p>
          </div>
          <a className="btn btn-gold" href="/api/couple/download/book" download>
            Преземи ја книгата
          </a>
        </div>
        <div className="dl-row">
          <div>
            <h2 id="dl-tables">Табели</h2>
            <p>Гости, буџет и распоред на маси, за Excel (ZIP со CSV).</p>
          </div>
          <a className="btn btn-ghost" href="/api/couple/download/tables" download>
            Преземи ги табелите
          </a>
        </div>
        <div className="dl-row">
          <div>
            <h2 id="dl-media">Фотографии и видеа</h2>
            <p>
              {media.parts.length === 0
                ? "Сè уште нема фотографии ни видеа."
                : `${mediaSummary.join(", ")}, во папки.${media.parts.length > 1 ? " Поделено на делови." : ""}`}
            </p>
          </div>
          {media.parts.length > 0 ? (
            <div className="dl-parts">
              {media.parts.map((bytes, i) => (
                <a key={i} className="btn btn-ghost" href={partHref("/api/couple/download/media", i + 1, media.before)} download>
                  {media.parts.length === 1 ? "Преземи ги сите" : `Дел ${i + 1} од ${media.parts.length}`} ({megabytes(bytes)})
                </a>
              ))}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
