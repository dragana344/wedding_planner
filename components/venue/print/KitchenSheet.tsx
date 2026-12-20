import "@/components/seating/print/print.css";
import "./kitchen.css";
import { PrintBar } from "@/components/seating/print/PrintBar";
import { formatChangedAt } from "@/lib/changes/format";
import { countOf, wordFor } from "@/lib/plural";
import { COUPLE_ALLERGY_NOTE, NO_ALLERGIES_MESSAGE } from "@/lib/kitchen-tables";
import { estimateNote, NO_MEAL_LABEL } from "@/lib/menu-numbers";
import type { KitchenSheetData } from "@/lib/venue/kitchen-sheet";
import { KitchenSketch } from "./KitchenSketch";
import { KitchenAllergyList, KitchenTablesBody } from "./KitchenTables";

const withEstimate = (n: number, estimated: number) => (estimated > 0 ? `${n} (${estimateNote(estimated)})` : String(n));

/** The printable kitchen sheet for one event (decision 10). */
export function KitchenSheet({ data, backHref }: { data: KitchenSheetData; backHref?: string }) {
  const { latest } = data;
  const facts = [
    ["Датум", data.date],
    ["Почеток", data.start],
    ["Сала", data.halls.join(", ")],
    ["Зафатени места", data.tables.totals.seats],
  ].filter(([, v]) => v !== "" && v !== null && v !== undefined);
  return (
    <div className="s3-print-root">
      <PrintBar title="Лист за кујна" text="А4, исправено. Менија, алергии и места по маса, без имиња на гости." backHref={backHref} />
      <section className="s3-print-page is-kitchen" aria-label="Лист за кујна">
        <header className="kitchen-head">
          <div>
            <p className="kitchen-sub">Лист за кујна</p>
            <h1 className="kitchen-title">{data.title}</h1>
          </div>
          <dl className="kitchen-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </header>

        <KitchenSketch rooms={data.sketch} />

        {!latest ? (
          <p className="kitchen-note">Парот сè уште не ги испратил бројките за мени.</p>
        ) : (
          <>
            <p className="kitchen-headcount">
              Вкупно лица: <b>{data.headcount}</b>
              {data.estimated > 0 ? <span className="kitchen-estimate">{` (${estimateNote(data.estimated)})`}</span> : null}
            </p>

            {data.changes.length > 0 ? (
              <div className="kitchen-section kitchen-changes" role="status">
                <b>Промени по испратените бројки - проверете со парот</b>
                <ul>
                  {data.changes.map((c) => (
                    <li key={c.id}>{c.text}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="kitchen-section">
              <h2>Менија</h2>
              <table className="kitchen-table">
                <thead>
                  <tr>
                    <th>Мени</th>
                    <th className="num">Порции</th>
                  </tr>
                </thead>
                <tbody>
                  {data.menus.map((m) => (
                    <tr key={m.id}>
                      <td>{m.name}</td>
                      <td className="num">
                        {m.count}
                        {m.estimated > 0 ? <span className="kitchen-estimate">{` (${estimateNote(m.estimated)})`}</span> : null}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td>
                      <b>Вкупно оброци</b>
                    </td>
                    <td className="num">
                      <b>{withEstimate(data.meals, data.estimated)}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>{NO_MEAL_LABEL}</td>
                    <td className="num">{data.noMeal}</td>
                  </tr>
                </tbody>
              </table>
              {latest.unanswered ? (
                <p className="kitchen-estimate">{`${countOf(latest.unanswered, "гостин", "гости")} ${wordFor(latest.unanswered, "немаше", "немаа")} одговор при испраќањето${data.estimated > 0 ? " - нивниот дел е проценка" : ""}.`}</p>
              ) : null}
            </div>
          </>
        )}

        {/* Before anything is sent, an empty list is not an all-clear: say nothing. */}
        {latest || data.tables.totals.allergies.length > 0 ? (
          <div className="kitchen-section">
            <h2>Алергии</h2>
            {data.allergySummary ? <p>{`${COUPLE_ALLERGY_NOTE}: ${data.allergySummary}`}</p> : null}
            <KitchenAllergyList view={data.tables} />
            {!data.allergySummary && data.tables.totals.allergies.length === 0 ? <p>{NO_ALLERGIES_MESSAGE}</p> : null}
          </div>
        ) : null}

        <div className="kitchen-section kitchen-tables-section">
          <h2>Распоред по маса</h2>
          <KitchenTablesBody view={data.tables} showAllergies={false} />
        </div>

        <p className="kitchen-foot">
          {latest ? `Бројки испратени на ${formatChangedAt(latest.sentAt)} (${latest.sentBy}). ` : ""}
          Генерирано на {data.generatedAt}.
        </p>
      </section>
    </div>
  );
}

