import "./print.css";
import type { PrintGuestGroup } from "@/lib/couple/guest-print";
import { ATTENDANCE_LABELS } from "@/lib/couple/guest-labels";
import { PrintBar } from "@/components/seating/print/PrintBar";
import { PrintFilter } from "./PrintFilter";

/** The couple's printable guest list: name, phone, party size, table and seat, status, menu and allergies, grouped by side for a wedding. */
export function PrintGuestList({
  title,
  subtitle,
  groups,
  fontClassName,
  backHref,
  filterOptions,
  filterValue = "all",
  showAttendance = true,
}: {
  title: string;
  subtitle: string;
  groups: PrintGuestGroup[];
  fontClassName?: string;
  backHref?: string;
  /** Pack D: the "what to print" choices (same set as the Excel export); the selector is left out when missing. */
  filterOptions?: { value: string; label: string }[];
  filterValue?: string;
  /** The "Само ресторан" mark; left off when the package has no personal links (attendance does nothing then). */
  showAttendance?: boolean;
}) {
  return (
    <div className={`gl-print-root ${fontClassName ?? ""}`}>
      <PrintBar title="Листа на гости за печатење" text="Листови А4, легнати. Насловите на колоните се повторуваат на секој лист." backHref={backHref}>
        {filterOptions ? <PrintFilter options={filterOptions} value={filterValue} /> : null}
      </PrintBar>
      <section className="gl-print-page" aria-label="Листа на гости">
        <header className="gl-print-head">
          <div>
            <h1 className="gl-print-title">{title}</h1>
            <span className="gl-print-sub">{subtitle}</span>
          </div>
          <dl className="gl-print-facts">
            <div>
              <dt>Покани</dt>
              <dd>{groups.reduce((n, g) => n + g.rows.length, 0)}</dd>
            </div>
            <div>
              <dt>Лица</dt>
              <dd>{groups.reduce((n, g) => n + g.totalPeople, 0)}</dd>
            </div>
          </dl>
        </header>
        {groups.map((group) => (
          <div key={group.label ?? "all"} className="gl-print-group">
            {group.label ? (
              <h2 className="gl-print-group-title">
                <span>{group.label}</span>
                <span>
                  {group.totalPeople} {group.totalPeople === 1 ? "лице" : "лица"}
                </span>
              </h2>
            ) : null}
            {group.rows.length === 0 ? (
              <p style={{ fontSize: 13 }}>Нема гости.</p>
            ) : (
              <table className="gl-print-table">
                <colgroup>
                  {[19, 13, 7, 10, 10, 14, 15, 12].map((w, i) => (
                    <col key={i} style={{ width: `${w}%` }} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    <th>Име и презиме</th>
                    <th>Телефон</th>
                    <th>Лица</th>
                    <th>Маса</th>
                    <th>Седиште</th>
                    <th>Статус</th>
                    <th>Мени</th>
                    <th>Алергии</th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        {row.fullName}
                        {row.manual ? <span className="gl-print-manual"> · рачно додаден</span> : null}
                        {showAttendance && row.restaurantOnly ? <span className="gl-print-manual"> · {ATTENDANCE_LABELS.restaurant_only}</span> : null}
                        {row.group ? <span className="gl-print-group-name">{row.group}</span> : null}
                      </td>
                      <td>{row.phone ?? "-"}</td>
                      <td>
                        {row.partySize}
                        {row.childrenCount > 0 ? ` (${row.childrenCount} деца)` : ""}
                      </td>
                      <td>{row.table || "-"}</td>
                      <td>{row.seat || "-"}</td>
                      <td>{row.status}</td>
                      <td>{row.menu || "-"}</td>
                      <td>{row.allergies ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
