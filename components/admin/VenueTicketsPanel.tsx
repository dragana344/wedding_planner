import Link from "next/link";
import { listVenueTickets, VENUE_TICKETS_LIMIT, type VenueTicketRow } from "@/lib/admin/venue-tickets";
import { RoutingChip } from "@/components/admin/InboxTable";
import { PanelUnavailable, panelFailed } from "@/components/admin/VenueStoragePanel";
import { SUPPORT_STATUS_LABEL, SUPPORT_STATUS_PILL } from "@/lib/support/status";
import { formatVenueDatePadded } from "@/lib/date";

// The admin venue page's "Барања за поддршка" panel: this venue's tickets
// (its own and its couples'), each opening the admin's ticket thread.
export async function VenueTicketsPanel({ venueId }: { venueId: string }) {
  const tickets = await listVenueTickets(venueId).catch(panelFailed("tickets"));
  return tickets ? <VenueTicketsView rows={tickets.rows} total={tickets.total} /> : <PanelUnavailable title="Барања за поддршка" />;
}

export function VenueTicketsView({ rows, total }: { rows: VenueTicketRow[]; total: number }) {
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Барања за поддршка ({total})</h2>
      </div>
      {rows.length === 0 ? (
        <p className="s1-empty">Нема барања од овој локал или неговите парови.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Наслов</th>
              <th>Од</th>
              <th>Статус</th>
              <th>Последно</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id}>
                <td data-label="Наслов" className="tc-main">
                  <Link href={`/admin/messages/ticket/${t.id}`}>{t.subject}</Link>
                </td>
                <td data-label="Од">
                  {t.source === "venue" ? "Локалот" : `Пар: ${t.coupleNames ?? "—"}`}
                  <div style={{ marginTop: 4 }}>
                    <RoutingChip routing={t.routing} />
                  </div>
                </td>
                <td data-label="Статус">
                  <span className={`pill ${SUPPORT_STATUS_PILL[t.status]}`}>{SUPPORT_STATUS_LABEL[t.status]}</span>
                  {t.awaitingAdmin ? <div className="muted">Чека одговор</div> : null}
                </td>
                <td data-label="Последно">{formatVenueDatePadded(t.lastActivityAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {total > rows.length ? (
        <p className="muted" style={{ padding: "0 20px 16px", margin: 0 }}>
          Прикажани се последните {VENUE_TICKETS_LIMIT}. Сите се во <Link href="/admin/messages">Пораки и барања</Link>.
        </p>
      ) : null}
    </section>
  );
}
