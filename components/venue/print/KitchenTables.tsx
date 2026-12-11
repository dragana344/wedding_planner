import {
  ALLERGY_COUNT_HINT,
  allergyHeadText,
  allergyPlaces,
  allergyPlacesText,
  allergyText,
  KITCHEN_EMPTY_MESSAGE,
  mismatchText,
  mixedGroupText,
  noChoiceText,
  seatsSummary,
  type KitchenTablesView,
} from "@/lib/kitchen-tables";
import { NO_MEAL_LABEL } from "@/lib/menu-numbers";

// The restaurant's table-by-table list (nameless by construction): which
// table, which seat, which menu to bring. Shared by the printed kitchen sheet
// and the event window's "Распоред по маса за кујна".

/** The notice over the tables: seats and the latest sending disagree. Shown, never hidden. */
export function KitchenTablesNotices({ view }: { view: KitchenTablesView }) {
  if (view.isEmpty) return null;
  return (
    <>
      {view.mismatch.length > 0 ? (
        <p className="kitchen-note is-warn" role="status">
          {mismatchText(view.mismatch, view.sentEstimated)}
        </p>
      ) : null}
      {view.seatingNotice ? (
        <p className="kitchen-note is-warn" role="status">
          {view.seatingNotice}
        </p>
      ) : null}
    </>
  );
}

const emptyTablesText = (n: number) =>
  n === 1 ? "1 маса без заседнати гости не е прикажана." : `${n} маси без заседнати гости не се прикажани.`;

/** The one place that lists the event's allergies: each with its number and the tables it goes to. */
export function KitchenAllergyList({ view }: { view: KitchenTablesView }) {
  const allergies = allergyPlaces(view);
  if (allergies.length === 0) return null;
  return (
    <div className="kitchen-allergies">
      <p className="kitchen-estimate">{ALLERGY_COUNT_HINT}</p>
      <ul>
        {allergies.map((a) => (
          <li key={a.text}>
            <b>{allergyHeadText(a)}</b>
            <span>{allergyPlacesText(a)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** `showAllergies`: false where the caller already has its own "Алергии" section (the printed sheet). */
export function KitchenTablesBody({ view, showAllergies = true }: { view: KitchenTablesView; showAllergies?: boolean }) {
  const allergies =
    showAllergies && view.totals.allergies.length > 0 ? (
      <>
        <p className="kitchen-allergies-title">Алергии</p>
        <KitchenAllergyList view={view} />
      </>
    ) : null;
  if (view.isEmpty) {
    // Nobody is seated, but the allergies of confirmed guests must not vanish.
    return (
      <>
        <p className="kitchen-empty">{KITCHEN_EMPTY_MESSAGE}</p>
        {allergies}
      </>
    );
  }
  const { totals } = view;
  return (
    <div className="kitchen-tables">
      <KitchenTablesNotices view={view} />
      <p className="kitchen-tables-total">
        Зафатени места: <b>{totals.seats}</b>
      </p>
      <ul className="kitchen-total-list">
        {totals.menus.map((m) => (
          <li key={m.name}>{`${m.count}× ${m.name}`}</li>
        ))}
        {totals.noMeal > 0 ? <li>{`${totals.noMeal}× ${NO_MEAL_LABEL}`}</li> : null}
        {totals.noChoice > 0 ? <li>{noChoiceText(totals.noChoice)}</li> : null}
        {totals.mixedGroups.map((g) => (
          <li key={`g${g.group}`}>{`Мешана група ${g.group} — ${mixedGroupText(g)}`}</li>
        ))}
      </ul>
      {allergies}
      {view.tables.map((t) => (
        <section className="kitchen-table-block" key={`${t.roomId}-${t.elementId}`} aria-label={t.title}>
          <h3>
            {t.title}
            <span className="kitchen-table-count">{` · ${t.seatCount} ${t.seatCount === 1 ? "место" : "места"}`}</span>
          </h3>
          {t.seatCount > 0 ? <p className="kitchen-table-summary">{seatsSummary(t)}</p> : null}
          {t.seats.length > 0 ? (
            <table className="kitchen-table">
              <thead>
                <tr>
                  <th>Столче</th>
                  <th>Мени</th>
                </tr>
              </thead>
              <tbody>
                {t.seats.map((s, i) => (
                  <tr key={`${s.seatNumber}-${i}`}>
                    <td>{s.seatNumber}</td>
                    <td>{s.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {t.mixedGroups.length > 0 ? (
            <ul className="kitchen-mixed">
              {t.mixedGroups.map((g) => (
                <li key={g.group}>{`Мешана група ${g.group}: ${mixedGroupText(g)}${g.seatsHere ? ` (на оваа маса: ${g.seatsHere})` : ""}`}</li>
              ))}
            </ul>
          ) : null}
          {t.allergies.length > 0 ? <p className="kitchen-table-allergy">{`Алергии: ${t.allergies.map(allergyText).join(", ")}`}</p> : null}
        </section>
      ))}
      {view.emptyTables > 0 ? <p className="kitchen-estimate">{emptyTablesText(view.emptyTables)}</p> : null}
    </div>
  );
}
