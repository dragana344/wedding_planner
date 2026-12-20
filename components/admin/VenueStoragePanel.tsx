import Link from "next/link";
import { getVenueStorage, type VenueStorage } from "@/lib/admin/storage";
import { dmy, formatStorage } from "@/lib/admin/inspect-format";
import { errorFields, log } from "@/lib/log";

// The admin venue page's "Простор" panel: what the venue keeps in storage,
// by kind (its events' files, then its own), and the events that take the
// most. Server component —
// the venue page mounts it with just the venue id.
export async function VenueStoragePanel({ venueId }: { venueId: string }) {
  // A failed read must not take the whole venue page down with it.
  const storage = await getVenueStorage(venueId).catch(panelFailed("storage"));
  return storage ? <VenueStorageView storage={storage} /> : <PanelUnavailable title="Простор" />;
}

/** For a panel's `.catch`: logs the failure and renders the panel as unavailable (null). */
export const panelFailed = (panel: string) => (err: unknown) => {
  log("error", "admin_venue_panel_failed", { panel, ...errorFields(err) });
  return null;
};

export function PanelUnavailable({ title }: { title: string }) {
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">{title}</h2>
      </div>
      <p className="s1-empty">Не може да се вчита во моментов. Освежете ја страницата.</p>
    </section>
  );
}

export function VenueStorageView({ storage }: { storage: VenueStorage }) {
  const kinds = [
    { label: "Фотографии во албумот", ...storage.photos },
    { label: "Видеа во албумот", ...storage.videos },
    { label: "Видео честитки", ...storage.greetings },
    { label: "Фотографии на поканите", ...storage.invitations },
    { label: "Фотографии од агенда", ...storage.agendaPhotos },
    // 0208: the venue's own files, not part of any one event's numbers.
    { label: "Лого на локалот", ...storage.venue.logo },
    { label: "Фотографии од настани (на локалот)", ...storage.venue.showcase },
    { label: "Фотографии во менијата", ...storage.venue.menu },
    { label: "Непотврдени прикачувања", ...storage.venue.pending },
  ];
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Простор: {formatStorage(storage.totalBytes)}</h2>
      </div>
      <table className="s1-tbl s1-cards">
        <thead>
          <tr>
            <th>Вид</th>
            <th>Датотеки</th>
            <th>Простор</th>
          </tr>
        </thead>
        <tbody>
          {kinds.map((k) => (
            <tr key={k.label}>
              <td data-label="Вид" className="tc-main">{k.label}</td>
              <td data-label="Датотеки">{k.count}</td>
              <td data-label="Простор">{formatStorage(k.bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {storage.topEvents.length === 0 ? (
        <p className="s1-empty">Ниеден настан сè уште нема датотеки.</p>
      ) : (
        <details className="adm-fold">
          <summary className="adm-fold-s">
            Настани со најмногу простор
            {storage.eventsWithFiles > storage.topEvents.length ? ` (${storage.topEvents.length} од ${storage.eventsWithFiles})` : ""}
          </summary>
          <table className="s1-tbl s1-cards">
            <thead>
              <tr>
                <th>Датум</th>
                <th>Пар</th>
                <th>Датотеки</th>
                <th>Простор</th>
              </tr>
            </thead>
            <tbody>
              {storage.topEvents.map((e) => (
                <tr key={e.eventId}>
                  <td data-label="Датум">{dmy(e.date)}</td>
                  <td data-label="Пар" className="tc-main">
                    <Link href={`/admin/events/${e.eventId}`}>{e.coupleNames}</Link>
                  </td>
                  <td data-label="Датотеки">{e.files}</td>
                  <td data-label="Простор">{formatStorage(e.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
