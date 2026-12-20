import Link from "next/link";
import { requireAdmin } from "@/lib/admin/guard";
import { Icon } from "@/components/venue/shell/Icon";
import {
  getOverviewStats,
  getSignupsByWeek,
  listAudit,
  listBillingAlerts,
  listOrphanedPayments,
  type BillingAlertRow,
  type OrphanedPaymentRow,
} from "@/lib/admin/queries";
import { formatDen } from "@/lib/money";
import { formatMkDate, formatSkopjeDateTime, formatVenueDatePadded } from "@/lib/date";
import { RESTRICTION_ANCHOR, RESTRICTION_LABELS } from "@/lib/venue/restriction";
import { startOfDaySkopjeIso, endOfDaySkopjeIso } from "@/lib/admin/audit-filters";
import { parseOverviewFilters, type OverviewSearchParams } from "@/lib/admin/overview-filters";
import { RangePanel } from "@/components/shared/RangePanel";

export const dynamic = "force-dynamic";


function WeeksTable({ weeks }: { weeks: { week: string; count: number }[] }) {
  return (
    <table className="s1-tbl s1-cards">
      <thead>
        <tr>
          <th>Недела од</th>
          <th>Нови локали</th>
        </tr>
      </thead>
      <tbody>
        {weeks.map((w) => (
          <tr key={w.week}>
            <td data-label="Недела од" className="tc-main">{formatMkDate(w.week)}</td>
            <td data-label="Нови локали">{w.count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ActionsTable({ rows }: { rows: { id: number; occurredAt: string; action: string }[] }) {
  if (rows.length === 0) return <p className="s1-empty">Нема акции во избраниот период.</p>;
  return (
    <table className="s1-tbl s1-cards">
      <thead>
        <tr>
          <th>Кога</th>
          <th>Акција</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td data-label="Кога">{formatSkopjeDateTime(r.occurredAt)}</td>
            <td data-label="Акција" className="tc-main">{r.action}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Decision 1: the billing reminders. Nothing happens to an overdue venue by
 * itself — the admin opens it and picks the restriction level (decision 4).
 */
function BillingAlerts({ overdue, soon }: { overdue: BillingAlertRow[]; soon: BillingAlertRow[] }) {
  const rows = [...overdue.map((r) => ({ ...r, late: true })), ...soon.map((r) => ({ ...r, late: false }))];
  return (
    <section className="panel" aria-label="Плаќања">
      <div className="panel-h">
        <h2 className="panel-t">
          Плаќања што бараат внимание {rows.length > 0 ? <span className="panel-n">{rows.length}</span> : null}
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="s1-empty">Нема задоцнети плаќања, ниту такви што истекуваат во следните 7 дена.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Локал</th>
              <th>Состојба</th>
              <th>Платено до</th>
              <th>Ограничување</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td data-label="Локал" className="tc-main">
                  <Link href={`/admin/venues/${r.id}`}>{r.name}</Link>
                </td>
                <td data-label="Состојба">
                  <span className={`pill ${r.late ? "p-bad" : "p-warn"}`}>{r.late ? "Задоцнето" : "Наскоро истекува"}</span>
                </td>
                <td data-label="Платено до">{formatVenueDatePadded(r.paidUntil)}</td>
                <td data-label="Ограничување">{RESTRICTION_LABELS[r.restriction]}</td>
                <td>
                  <Link className="tbl-link" href={`/admin/venues/${r.id}#${RESTRICTION_ANCHOR}`}>
                    Ограничи
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** 0208: payments of deleted venues stay for accounting; shown only when there are any. */
function OrphanedPayments({ rows }: { rows: OrphanedPaymentRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="panel" aria-label="Плаќања од избришани локали">
      <div className="panel-h">
        <h2 className="panel-t">
          Плаќања од избришани локали <span className="muted">({rows.length})</span>
        </h2>
      </div>
      <table className="s1-tbl s1-cards">
        <thead>
          <tr>
            <th>Локал</th>
            <th>Примено</th>
            <th>Износ</th>
            <th>Период</th>
            <th>Белешка</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td data-label="Локал" className="tc-main">{p.venueName ?? "-"}</td>
              <td data-label="Примено">{formatVenueDatePadded(p.receivedOn)}</td>
              <td data-label="Износ">{formatDen(p.amount)}</td>
              <td data-label="Период">
                {formatVenueDatePadded(p.periodFrom)} – {formatVenueDatePadded(p.periodTo)}
              </td>
              <td data-label="Белешка">{p.note ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<OverviewSearchParams> }) {
  await requireAdmin({ page: true });
  const filters = parseOverviewFilters(await searchParams);

  const [stats, audit, rangedWeeks, rangedActions, billing, orphanedPayments] = await Promise.all([
    getOverviewStats(),
    listAudit({ actorType: "admin" }),
    filters.signups ? getSignupsByWeek(filters.signups) : Promise.resolve(null),
    filters.actions
      ? listAudit({ actorType: "admin", from: startOfDaySkopjeIso(filters.actions.from), to: endOfDaySkopjeIso(filters.actions.to) })
      : Promise.resolve(null),
    listBillingAlerts(),
    // A failed read of this rarely-used list must not take the home page down.
    listOrphanedPayments().catch(() => [] as OrphanedPaymentRow[]),
  ]);

  // Each popup's "reset" link must drop only its own two query params,
  // keeping the other popup's range intact — a bare "/admin" link would
  // silently clear both at once if an admin had them open together.
  const signupsResetHref = (() => {
    if (!filters.actions) return "/admin";
    const p = new URLSearchParams({ actionsFrom: filters.actions.from, actionsTo: filters.actions.to });
    return `/admin?${p}`;
  })();
  const actionsResetHref = (() => {
    if (!filters.signups) return "/admin";
    const p = new URLSearchParams({ signupsFrom: filters.signups.from, signupsTo: filters.signups.to });
    return `/admin?${p}`;
  })();

  const tiles = [
    { icon: "tables", label: "Локали", value: stats.venues },
    { icon: "check", label: "Активни (30 дена)", value: stats.activeVenues },
    { icon: "ban", label: "Блокирани", value: stats.blockedVenues },
    { icon: "cal-dot", label: "Настани (30 дена)", value: stats.upcomingEvents },
    { icon: "msg", label: "Нови пораки", value: stats.newMessages },
  ];

  return (
    <div className="wrap">
      <section className="tiles" aria-label="Преглед">
        {tiles.map((t) => (
          <div key={t.label} className="tile">
            <span className="badge">
              <Icon name={t.icon} size="lg" />
            </span>
            <div>
              <div className="num">{t.value}</div>
              <div className="lab">{t.label}</div>
            </div>
          </div>
        ))}
      </section>

      <BillingAlerts overdue={billing.overdue} soon={billing.soon} />
      <OrphanedPayments rows={orphanedPayments} />

      <div className="adm-cols">
      <section className="panel">
        <div className="panel-h">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <h2 className="panel-t">Нови локали по недела</h2>
            <RangePanel
              title="Регистрации по период"
              fromName="signupsFrom"
              toName="signupsTo"
              defaultFrom={filters.signups?.from}
              defaultTo={filters.signups?.to}
              isOpen={Boolean(filters.signups)}
              resetHref={signupsResetHref}
              resetLabel="Избери друг период"
            >
              {rangedWeeks ? <WeeksTable weeks={rangedWeeks} /> : <p className="muted">Изберете период и притиснете „Прикажи“.</p>}
            </RangePanel>
          </div>
        </div>
        <WeeksTable weeks={stats.signupsByWeek} />
      </section>

      <section className="panel">
        <div className="panel-h">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <h2 className="panel-t">Последни админ акции</h2>
            <RangePanel
              title="Админ акции по период"
              fromName="actionsFrom"
              toName="actionsTo"
              defaultFrom={filters.actions?.from}
              defaultTo={filters.actions?.to}
              isOpen={Boolean(filters.actions)}
              resetHref={actionsResetHref}
              resetLabel="Избери друг период"
            >
              {rangedActions ? (
                <>
                  <ActionsTable rows={rangedActions.rows} />
                  {rangedActions.hasMore ? (
                    <p className="muted" style={{ marginTop: 8 }}>
                      Прикажани се првите {rangedActions.rows.length}. <Link href="/admin/audit">Целосен дневник →</Link>
                    </p>
                  ) : null}
                </>
              ) : (
                <p className="muted">Изберете период и притиснете „Прикажи“.</p>
              )}
            </RangePanel>
          </div>
        </div>
        {audit.rows.length === 0 ? (
          <p className="s1-empty">Нема забележани акции.</p>
        ) : (
          <table className="s1-tbl s1-cards">
            <thead>
              <tr>
                <th>Кога</th>
                <th>Акција</th>
              </tr>
            </thead>
            <tbody>
              {audit.rows.slice(0, 8).map((r) => (
                <tr key={r.id}>
                  <td data-label="Кога">{formatSkopjeDateTime(r.occurredAt)}</td>
                  <td data-label="Акција" className="tc-main">{r.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      </div>
    </div>
  );
}
