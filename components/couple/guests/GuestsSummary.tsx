import { useFeatureLocked } from "@/components/shared/LockedFeaturesContext";
import type { GuestStats } from "@/lib/couple/guests";
import "@/components/couple/StatSummaryCard.css";
import "./GuestsSummary.css";
import { MenuNumbersSend } from "@/components/couple/guests/MenuNumbersSend";
import { donutAltText, donutSegments, type DonutSegment } from "@/lib/couple/guest-donut";
import { DOT, oneLine } from "@/lib/dot";

// A17 / pack D: who has answered what, as a donut with a legend that carries
// the counts AND percentages (so the split never depends on color alone, and
// the chart has a text alternative). Semantic green / amber / red on the
// ivory card; the percentages always add up to 100.
const RADIUS = 46;
const STROKE = 16;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Donut({ segments, total, label }: { segments: DonutSegment[]; total: number; label: string }) {
  let start = 0;
  // A small gap between segments, so neighbours (green / red) never touch at the seam.
  const shown = segments.filter((s) => s.count > 0);
  const gap = shown.length > 1 ? 2.5 : 0;
  return (
    <svg className="guests-donut" viewBox="0 0 120 120" role="img" aria-label={label}>
      <circle cx="60" cy="60" r={RADIUS} fill="none" stroke="#efe4cb" strokeWidth={STROKE} />
      {total > 0
        ? shown.map((s) => {
              const full = (s.count / total) * CIRCUMFERENCE;
              const length = Math.max(Math.min(full, 1), full - gap);
              const offset = -start;
              start += full;
              return (
                <circle
                  key={s.key}
                  cx="60"
                  cy="60"
                  r={RADIUS}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={STROKE}
                  strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
                  strokeDashoffset={offset}
                  transform="rotate(-90 60 60)"
                >
                  <title>{`${s.label}: ${s.count} (${s.percent}%)`}</title>
                </circle>
              );
            })
        : null}
      <text x="60" y="58" textAnchor="middle" className="guests-donut-num">
        {total}
      </text>
      <text x="60" y="76" textAnchor="middle" className="guests-donut-cap">
        вкупно
      </text>
    </svg>
  );
}

export function GuestsSummary({
  stats,
  canSendNumbers = false,
  manualCount = 0,
  pendingAnswers = 0,
}: {
  stats: GuestStats;
  canSendNumbers?: boolean;
  /** Guests the couple typed in by hand ("Рачно евидентирани гости"). */
  manualCount?: number;
  /** Answers still under "Да се провери": no total below includes them. */
  pendingAnswers?: number;
}) {
  const segments = donutSegments(stats);
  const altText = donutAltText(segments, stats.total, manualCount);
  // A package without personal links sends no invitations: "0 / 80 sent" would ask for what cannot be done.
  const sendsInvitations = !useFeatureLocked("personal_invite_links") || stats.invitationsSent > 0;

  return (
    <div className="panel couple-card stat-summary">
      <p className="stat-summary-eyebrow">Гости</p>

      <div className="stat-summary-headline">
        <div className="stat-summary-stat stat-summary-stat-main">
          <span className="stat-summary-num">{stats.total}</span>
          <span className="stat-summary-sub">покани на листата</span>
        </div>
        <div className="stat-summary-headline-secondary">
          <div className="stat-summary-stat">
            <span className="stat-summary-num">{stats.totalAttending}</span>
            <span className="stat-summary-sub">лица доаѓаат</span>
          </div>
          {sendsInvitations ? (
            <div className="stat-summary-stat">
              <span className="stat-summary-num">
                {stats.invitationsSent} / {stats.total}
              </span>
              <span className="stat-summary-sub">испратени покани</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="guests-donut-row">
        <Donut segments={segments} total={stats.total} label={altText} />
        <ul className="guests-donut-legend">
          {segments.map((s) => (
            <li key={s.key}>
              <span aria-hidden className="stat-summary-dot" style={{ background: s.color }} />
              <span>{`${s.label} ${oneLine(`${s.count} (${s.percent}%)`)}`}</span>
            </li>
          ))}
          <li className="guests-donut-total">
            <span>{`Вкупно гости ${stats.total}`}</span>
          </li>
          <li className="guests-donut-manual">
            <span>{`Рачно евидентирани гости ${manualCount}`}</span>
          </li>
        </ul>
      </div>

      <div className="guests-summary-more">
        {stats.total > 0 ? (
          <>
            {/* Numbers only: menus as "name count", and how many have given a final answer. */}
            {stats.menus.some((m) => m.count > 0) || stats.childrenAttending > 0 ? (
              <p className="guests-summary-menu">
                {[
                  ...stats.menus.filter((m) => m.count > 0).map((m) => `${m.name} ${m.count}`),
                  ...(stats.childrenAttending > 0 ? [`Деца ${stats.childrenAttending}`] : []),
                  ...(stats.noMeal > 0 ? [`Без оброк ${stats.noMeal}`] : []),
                ].join(DOT)}
              </p>
            ) : null}
            <p className="guests-summary-menu" title={stats.notDone.length > 0 ? stats.notDone.map((g) => g.full_name).join(", ") : undefined}>
              {`Одговориле ${stats.total - stats.notDone.length} / ${stats.total}`}
            </p>
          </>
        ) : null}
        {pendingAnswers > 0 ? (
          <p className="guests-summary-menu" role="note">
            {pendingAnswers === 1 ? "1 одговор чека" : `${pendingAnswers} одговори чекаат`} проверка и не {pendingAnswers === 1 ? "е" : "се"} во бројките.
          </p>
        ) : null}
        {canSendNumbers && stats.menus.length > 0 ? <MenuNumbersSend refreshKey={stats} /> : null}
      </div>
    </div>
  );
}
