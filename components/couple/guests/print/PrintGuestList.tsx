import "./print.css";
import type { PrintGuestGroup } from "@/lib/couple/guest-print";
import { ATTENDANCE_LABELS } from "@/lib/couple/guest-labels";
import { PrintButton } from "@/components/seating/print/PrintButton";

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
      <div className="gl-print-toolbar">
        {backHref ? <a href={backHref}>← Назад</a> : null}
        {filterOptions ? (
          <form method="get" className="gl-print-filter">
            <label>
              <span>Прикажи:</span>
              <select name="filter" defaultValue={filterValue} aria-label="Кои гости да се испечатат">
                {filterOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Примени</button>
          </form>
        ) : null}
        <PrintButton />
      </div>
      <section className="gl-print-page" aria-label="Листа на гости">
        <header className="gl-print-head">
          <h1 className="gl-print-title">{title}</h1>
          <span className="gl-print-sub">{subtitle}</span>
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
                      <td>{row.phone ?? "—"}</td>
                      <td>
                        {row.partySize}
                        {row.childrenCount > 0 ? ` (${row.childrenCount} деца)` : ""}
                      </td>
                      <td>{row.table || "—"}</td>
                      <td>{row.seat || "—"}</td>
                      <td>{row.status}</td>
                      <td>{row.menu || "—"}</td>
                      <td>{row.allergies ?? "—"}</td>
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
