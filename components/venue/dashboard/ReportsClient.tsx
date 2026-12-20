"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { STATUS_META, TYPE_META } from "@/lib/venue/event-display";
import type { ReportData, ReportFilters } from "@/lib/venue/reports";
import { estimateNote } from "@/lib/menu-numbers";
import { useManagerElevation, reportElevationRejected } from "@/components/venue/shell/ManagerElevationContext";
import { ManagerNote } from "@/components/venue/shell/ManagerNote";

// Spelled out rather than Intl: browsers without Macedonian month data
// (some phone/headless builds) print "2026 M07" instead of a name.
const MONTHS = ["јануари", "февруари", "март", "април", "мај", "јуни", "јули", "август", "септември", "октомври", "ноември", "декември"];
const NUMBER = new Intl.NumberFormat("de-DE"); // 230.000 — the dot grouping used for денари

function monthLabel(month: string): string {
  const [year, mm] = month.split("-");
  return `${MONTHS[Number(mm) - 1]} ${year}`;
}

function money(n: number): string {
  return `${NUMBER.format(Math.round(n))} ден`;
}

/** One series (count per category), so one hue; every bar carries its label
 * and value. Each bar's width is its share of the whole (count / total
 * across every row), not relative to the largest single category — with 2
 * events split 1 confirmed / 1 in preparation, both bars show half-full,
 * not both full just because they're tied for "most." */
function Bars({ rows }: { rows: { label: string; count: number }[] }) {
  const total = Math.max(1, rows.reduce((sum, r) => sum + r.count, 0));
  return (
    <ul className="s3-bars">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${r.count}`}>
          <span className="s3-bar-label">{r.label}</span>
          <span className="s3-bar-track">
            <span className="s3-bar-fill" style={{ width: `${(r.count / total) * 100}%` }} />
          </span>
          <span className="s3-bar-num">{r.count}</span>
        </li>
      ))}
    </ul>
  );
}

/** Извештаи (B9; decision 5): period and hall filter, the venue's own money (contracted, paid, still owed),
 * final guest numbers with their source, cancelled apart, months, types, statuses, fill per hall. */
export function ReportsClient({
  initialReport,
  rooms,
  filters,
}: {
  /** Already-resolved data for the locked-feature (sample) branch — the page
   * never fetches real data in that case regardless of elevation. */
  initialReport?: ReportData;
  rooms: { id: string; name: string }[];
  filters: ReportFilters;
}) {
  const { token: managerToken } = useManagerElevation();
  const router = useRouter();
  const [report, setReport] = useState<ReportData | null>(initialReport ?? null);
  const [reportError, setReportError] = useState<string | null>(null);
  // A filter change keeps the previous numbers on screen until the new ones
  // arrive — this says they are being replaced, so they aren't misread.
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (initialReport) return; // sample-report (locked-feature) branch already has its data
    if (!managerToken) {
      setReport(null);
      setReportError(null); // an old failure must not greet the next login
      return;
    }
    const controller = new AbortController();
    setIsLoading(true);
    const params = new URLSearchParams();
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    if (filters.roomId) params.set("room", filters.roomId);
    fetch(`/api/venue/reports?${params.toString()}`, { headers: { "x-venue-manager-token": managerToken }, signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          if (res.status === 403) reportElevationRejected(body?.error);
          setReportError(body?.error ?? "Извештајот не можеше да се вчита.");
          return;
        }
        setReport(await res.json());
        setReportError(null);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return; // superseded by a newer filter/token change
        setReportError("Извештајот не можеше да се вчита.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false);
      });
    return () => controller.abort();
  }, [managerToken, filters.from, filters.to, filters.roomId, initialReport]);

  if (!managerToken && !initialReport) {
    return (
      <div className="wrap">
        <ManagerNote className="muted">Извештаите се достапни само за менаџери.</ManagerNote>
      </div>
    );
  }
  if (!report) {
    return reportError ? (
      <p role="alert" style={{ padding: 24 }}>{reportError}</p>
    ) : (
      <p className="muted" style={{ padding: 24 }}>Се вчитува...</p>
    );
  }

  const { totals } = report;
  // Where the guest numbers came from, so an estimate is never read as final.
  const sourceLine = [
    totals.guestSources.numbers > 0 ? `${totals.guestSources.numbers} по испратени бројки за мени` : null,
    totals.guestSources.confirmed > 0 ? `${totals.guestSources.confirmed} по потврдени гости` : null,
    totals.guestSources.estimate > 0 ? `${totals.guestSources.estimate} по проценка на локалот` : null,
  ]
    .filter(Boolean)
    .join(", ");

  // A plain <form method="get"> submit is a full browser navigation, which
  // remounts PanelShell's ManagerElevationProvider and drops the manager's
  // token (held only in React state, by design — final review finding: the
  // filter form was unusable for an elevated manager, since submitting it
  // always bounced them back to "managers only"). router.push keeps the URL
  // (and so the locked/sample branch's server-side read, and shareable
  // links) working exactly as before, without the hard reload.
  function handleFilterSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    for (const key of ["from", "to", "room"]) {
      const value = data.get(key);
      if (typeof value === "string" && value) params.set(key, value);
    }
    router.push(`/venue/reports${params.size > 0 ? `?${params.toString()}` : ""}`);
  }

  return (
    <div className="wrap">
      <section className="panel">
        <form onSubmit={handleFilterSubmit} className="s3-report-filter">
          <label className="lab-s">
            Од
            <input className="fld" type="date" name="from" defaultValue={filters.from} />
          </label>
          <label className="lab-s">
            До
            <input className="fld" type="date" name="to" defaultValue={filters.to} />
          </label>
          <label className="lab-s">
            Сала
            <select className="fld" name="room" defaultValue={filters.roomId ?? ""}>
              <option value="">Сите сали</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-gold" disabled={isLoading}>
            {isLoading ? "Се вчитува..." : "Прикажи"}
          </button>
        </form>
        {reportError ? <p role="alert" style={{ margin: "0 20px 16px" }}>{reportError}</p> : null}
      </section>

      <section
        className="tiles tiles-compact"
        aria-label="Вкупно"
        aria-busy={isLoading}
        style={{
          gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
          ...(isLoading ? { opacity: 0.55 } : {}),
        }}
      >
        <div className="tile">
          <div>
            <div className="num">{totals.events}</div>
            <div className="lab">
              Настани
              <span>{totals.deleted > 0 ? `без откажани, од кои ${totals.deleted} избришани` : "без откажани"}</span>
            </div>
          </div>
        </div>
        <div className="tile">
          <div>
            <div className="num">{NUMBER.format(totals.guests)}</div>
            <div className="lab">
              Гости
              <span>{totals.guestsEstimated > 0 ? `конечни бројки, ${estimateNote(totals.guestsEstimated)}` : "конечни бројки"}</span>
            </div>
          </div>
        </div>
        <div className="tile">
          <div>
            <div className="num" style={{ whiteSpace: "nowrap" }}>{money(totals.contracted)}</div>
            <div className="lab">Договорено<span>вкупна цена, без откажани</span></div>
          </div>
        </div>
        <div className="tile">
          <div>
            <div className="num" style={{ whiteSpace: "nowrap" }}>{money(totals.paid)}</div>
            <div className="lab">Платено<span>со задржаните капари</span></div>
          </div>
        </div>
        <div className="tile">
          <div>
            <div className="num" style={{ whiteSpace: "nowrap" }}>{money(totals.owed)}</div>
            <div className="lab">Останува да се плати<span>договорено − платено</span></div>
          </div>
        </div>
        <div className="tile">
          <div>
            <div className="num">{report.cancelled.count}</div>
            <div className="lab">Откажани<span>{`задржани капари: ${money(report.cancelled.keptDeposits)}`}</span></div>
          </div>
        </div>
      </section>
      {sourceLine ? (
        <p className="ev-hint" data-testid="guest-sources" style={{ margin: "0 4px 12px" }}>
          {`Гости по настани: ${sourceLine}.`}
        </p>
      ) : null}

      {totals.events === 0 && report.cancelled.count === 0 ? (
        <section className="panel">
          <p className="ev-hint" style={{ padding: 20 }}>Нема настани во избраниот период.</p>
        </section>
      ) : (
        <div className="dash-grid rp-cols">
          <section className="panel">
            <div className="panel-h">
              <h2 className="panel-t">По месец</h2>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="s3-report-table" aria-label="По месец">
                <thead>
                  <tr>
                    <th>Месец</th>
                    <th>Настани</th>
                    <th>Гости</th>
                    <th>Договорено</th>
                    <th>Платено</th>
                    <th>Останува</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byMonth.map((m) => (
                    <tr key={m.month}>
                      <td>{monthLabel(m.month)}</td>
                      <td data-label="Настани">{m.events}</td>
                      <td data-label="Гости" className="is-wide">{NUMBER.format(m.guests)}</td>
                      <td data-label="Договорено">{money(m.contracted)}</td>
                      <td data-label="Платено">{money(m.paid)}</td>
                      <td data-label="Останува">{money(m.owed)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel">
            <div className="panel-h">
              <h2 className="panel-t">Пополнетост по сала</h2>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="s3-report-table" aria-label="По сала">
                <thead>
                  <tr>
                    <th>Сала</th>
                    <th>Настани</th>
                    <th>Места</th>
                    <th>Просечна пополнетост</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byRoom.map((r) => (
                    <tr key={r.roomId}>
                      <td>{r.roomName}</td>
                      <td data-label="Настани">{r.events}</td>
                      <td data-label="Места">{r.seatCapacity || "-"}</td>
                      <td data-label="Пополнетост">{r.avgFill == null ? "-" : `${Math.round(r.avgFill * 100)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ev-hint" style={{ margin: "8px 20px 16px" }}>
              Настан во повеќе сали се брои во секоја, па збирот по сали не е вкупниот број настани.
            </p>
          </section>

          <section className="panel">
            <div className="panel-h">
              <h2 className="panel-t">По вид</h2>
            </div>
            <Bars rows={report.byType.map((t) => ({ label: TYPE_META[t.type]?.label ?? t.type, count: t.count }))} />
          </section>

          <section className="panel">
            <div className="panel-h">
              <h2 className="panel-t">По статус</h2>
            </div>
            <Bars rows={report.byStatus.map((s) => ({ label: STATUS_META[s.status]?.label ?? s.status, count: s.count }))} />
          </section>
        </div>
      )}
    </div>
  );
}
