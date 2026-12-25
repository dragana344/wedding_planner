import Link from "next/link";
import type {
  InspectEvent,
  InspectHall,
  InspectManager,
  InspectMenu,
  InspectOverview as InspectOverviewData,
  InspectReservationDay,
  InspectSettings as InspectSettingsData,
  InspectVenue,
} from "@/lib/admin/inspect";
import { INSPECT_RESERVATION_DAYS } from "@/lib/admin/inspect";
import { dmy, formatStorage } from "@/lib/admin/inspect-format";
import { addDaysToIso } from "@/lib/date";
import { STATUS_META, eventTypeLabel, formatTimeRange } from "@/lib/venue/event-display";
import { RESTRICTION_LABELS, isRestrictionLevel } from "@/lib/venue/restriction";
import { DOT } from "@/lib/dot";

// The sections of "Погледни како локалот" (app/admin/(panel)/venues/[id]/
// inspect/page.tsx). Display only: there is no form, button or write here —
// the only controls are links between tabs and pages.

const yesNo = (v: boolean) => (v ? "Да" : "Не");

export function InspectHeader({ venue }: { venue: InspectVenue }) {
  const restriction = venue.restriction
    ? isRestrictionLevel(venue.restriction.level)
      ? RESTRICTION_LABELS[venue.restriction.level]
      : venue.restriction.level
    : null;
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Погледни како локалот: {venue.name}</h2>
      </div>
      <div style={{ padding: "12px 20px 16px", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 }}>
        <p role="note" className="pill p-info" style={{ margin: 0, justifySelf: "start", maxWidth: "100%", whiteSpace: "normal" }}>
          Преглед само за читање - ништо не може да се промени
        </p>
        <p className="muted" style={{ margin: 0 }}>
          Ниво: {venue.planName} · Отворен: {dmy(venue.createdAt)}
          {restriction ? ` · Ограничување: ${restriction}` : ""}
          {!restriction && venue.blockedAt ? " · Блокиран" : ""}
          {venue.deletionScheduledFor ? ` · Бришење закажано за ${dmy(venue.deletionScheduledFor)}` : ""}
        </p>
        <p className="muted" style={{ margin: 0 }}>
          Списоците на гости, имињата на гостите, алергиите и контактите на паровите не се прикажуваат овде.
        </p>
      </div>
    </section>
  );
}

export function InspectOverview({ overview }: { overview: InspectOverviewData }) {
  const tiles = [
    { label: "Настани (вкупно)", value: overview.events },
    { label: "Претстојни настани", value: overview.upcomingEvents },
    { label: "Откажани настани", value: overview.cancelledEvents },
    { label: "Резервации (30\u00a0дена)", value: overview.reservationsNext30Days },
    { label: "Сали", value: overview.halls },
    { label: "Маси", value: overview.tables },
    { label: "Менија", value: overview.menus },
    { label: "Менаџери", value: overview.managers },
    { label: "Последна најава", value: overview.lastSignInAt ? dmy(overview.lastSignInAt) : "Сè уште нема" },
    { label: "Простор", value: formatStorage(overview.storageBytes) },
  ];
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Преглед</h2>
      </div>
      <table className="s1-tbl s1-cards">
        <tbody>
          {tiles.map((t) => (
            <tr key={t.label}>
              <td className="tc-main">{t.label}</td>
              <td>{t.value}</td>
            </tr>
          ))}
          {overview.archivedHalls > 0 ? (
            <tr>
              <td className="tc-main">Архивирани сали</td>
              <td>{overview.archivedHalls}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </section>
  );
}

const SOURCE_LABEL: Record<NonNullable<InspectEvent["finalGuestsSource"]>, string> = {
  numbers: "по менија",
  confirmed: "потврдени",
  estimate: "проценка",
};

function Pager({ base, page, pageCount }: { base: string; page: number; pageCount: number }) {
  if (pageCount <= 1) return null;
  const href = (p: number) => `${base}${base.includes("?") ? "&" : "?"}page=${p}`;
  return (
    <nav aria-label="Страници" style={{ display: "flex", gap: 12, alignItems: "center", padding: "12px 20px" }}>
      {page > 1 ? <Link href={href(page - 1)} prefetch={false}>‹ Претходна</Link> : <span className="muted">‹ Претходна</span>}
      <span>
        Страница {page} од {pageCount}
      </span>
      {page < pageCount ? <Link href={href(page + 1)} prefetch={false}>Следна ›</Link> : <span className="muted">Следна ›</span>}
    </nav>
  );
}

export function InspectEvents({
  venueId,
  events,
  page,
  pageCount,
  total,
  today,
}: {
  venueId: string;
  events: InspectEvent[];
  page: number;
  pageCount: number;
  total: number;
  today: string;
}) {
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Настани ({total})</h2>
      </div>
      {events.length === 0 ? (
        <p className="s1-empty">Нема настани.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Датум</th>
              <th>Време</th>
              <th>Пар / настан</th>
              <th>Сали</th>
              <th>Статус</th>
              <th>Гости</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className={e.date < today ? "row-past" : undefined}>
                <td data-label="Датум">{dmy(e.date)}</td>
                <td data-label="Време">{formatTimeRange(e.startTime, e.endTime) ?? "-"}</td>
                <td data-label="Пар / настан" className="tc-main">
                  {e.coupleNames}
                  <div className="muted">
                    {eventTypeLabel({ event_type: e.type, event_type_label: e.typeLabel })}
                    {e.mini ? " · мал настан" : ""}
                  </div>
                </td>
                <td data-label="Сали">{e.halls.length ? e.halls.join(", ") : "-"}</td>
                <td data-label="Статус">
                  <span className={`pill ${STATUS_META[e.status]?.pill ?? "p-info"}`}>{STATUS_META[e.status]?.label ?? e.status}</span>
                </td>
                <td data-label="Гости">
                  {e.finalGuests ?? "-"}
                  {e.finalGuestsSource ? <span className="muted"> ({SOURCE_LABEL[e.finalGuestsSource]})</span> : null}
                  {e.contractedGuests !== null ? <div className="muted">Договорени: {e.contractedGuests}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager base={`/admin/venues/${venueId}/inspect?tab=events`} page={page} pageCount={pageCount} />
    </section>
  );
}

export function InspectReservations({ venueId, from, days }: { venueId: string; from: string; days: InspectReservationDay[] }) {
  const to = addDaysToIso(from, INSPECT_RESERVATION_DAYS - 1);
  const link = (start: string) => `/admin/venues/${venueId}/inspect?tab=reservations&from=${start}`;
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">
          Резервации по ден: {dmy(from)} – {dmy(to)}
        </h2>
      </div>
      <nav aria-label="Период" className="panel-b" style={{ display: "flex", gap: 12 }}>
        <Link href={link(addDaysToIso(from, -INSPECT_RESERVATION_DAYS))} prefetch={false}>‹ Претходни {INSPECT_RESERVATION_DAYS} дена</Link>
        <Link href={link(addDaysToIso(from, INSPECT_RESERVATION_DAYS))} prefetch={false}>Следни {INSPECT_RESERVATION_DAYS} дена ›</Link>
      </nav>
      {days.length === 0 ? (
        <p className="s1-empty">Нема резервации во овој период.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Ден</th>
              <th>Резервации</th>
              <th>Луѓе</th>
              <th>За мали настани</th>
              <th>Откажани</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <td data-label="Ден" className="tc-main">{dmy(d.day)}</td>
                <td data-label="Резервации">{d.reservations}</td>
                <td data-label="Луѓе">{d.people}</td>
                <td data-label="За мали настани">{d.forEvents}</td>
                <td data-label="Откажани">{d.cancelled}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted panel-b" style={{ margin: 0 }}>
        Само бројки по ден - имињата и телефоните на гостите не се прикажуваат.
      </p>
    </section>
  );
}

export function InspectHalls({ halls }: { halls: InspectHall[] }) {
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Сали и маси</h2>
      </div>
      {halls.length === 0 ? (
        <p className="s1-empty">Нема сали.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Сала</th>
              <th>Големина</th>
              <th>Видови маси</th>
              <th>Маси на планот</th>
            </tr>
          </thead>
          <tbody>
            {halls.map((h) => (
              <tr key={h.id} className={h.archived ? "row-past" : undefined}>
                <td data-label="Сала" className="tc-main">
                  {h.name}
                  {h.archived ? <span className="muted"> (архивирана)</span> : null}
                </td>
                <td data-label="Големина">{h.sizeM ?? "-"}</td>
                <td data-label="Видови маси">
                  {h.tableTypes.length === 0
                    ? "-"
                    : h.tableTypes.map((t) => `${t.name}: ${t.quantity} × ${t.seats} места`).join(DOT)}
                </td>
                <td data-label="Маси на планот">{h.placedTables}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function InspectMenus({ menus, dishes }: { menus: InspectMenu[]; dishes: number }) {
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Менија</h2>
      </div>
      <p className="muted panel-b" style={{ margin: 0 }}>
        Јадења во листата на локалот: {dishes}
      </p>
      {menus.length === 0 ? (
        <p className="s1-empty">Нема менија.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Мени</th>
              <th>Јадења</th>
              <th>Избрано на настани</th>
            </tr>
          </thead>
          <tbody>
            {menus.map((m) => (
              <tr key={m.id} className={m.archived ? "row-past" : undefined}>
                <td data-label="Мени" className="tc-main">
                  {m.name}
                  {m.archived ? <span className="muted"> (архивирано)</span> : null}
                </td>
                <td data-label="Јадења">{m.items}</td>
                <td data-label="Избрано на настани">{m.usedByEvents}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function InspectManagers({ managers }: { managers: InspectManager[] }) {
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Менаџери</h2>
      </div>
      {managers.length === 0 ? (
        <p className="s1-empty">Нема менаџери.</p>
      ) : (
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Име</th>
              <th>Улога</th>
              <th>Додаден</th>
              <th>Најава</th>
            </tr>
          </thead>
          <tbody>
            {managers.map((m) => (
              <tr key={m.id}>
                <td data-label="Име" className="tc-main">{m.name}</td>
                <td data-label="Улога">{m.isOwner ? "Сопственик" : "Менаџер"}</td>
                <td data-label="Додаден">{dmy(m.createdAt)}</td>
                <td data-label="Најава">{m.locked ? "Привремено заклучена" : "Во ред"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function InspectSettings({ settings }: { settings: InspectSettingsData }) {
  const rows: [string, string][] = [
    ["Адреса", settings.address || "-"],
    ["Телефон", settings.phone || "-"],
    ["Лого", yesNo(settings.hasLogo)],
    ["Боја", settings.brandColor ?? "-"],
    ["Паровите сами го уредуваат распоредот", yesNo(settings.coupleSeatingSelfEdit)],
    ["Рок за одговор (дена пред настанот)", String(settings.rsvpDeadlineDays)],
    ["Прифатени услови", settings.termsVersion && settings.termsAcceptedAt ? `${settings.termsVersion} (${dmy(settings.termsAcceptedAt)})` : "Не"],
    ["Посебни поставки на функции", String(settings.featureOverrides)],
  ];
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Поставки</h2>
      </div>
      <table className="s1-tbl s1-cards">
        <tbody>
          {rows.map(([label, value]) => (
            <tr key={label}>
              <td className="tc-main">{label}</td>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
