"use client";

import { useState } from "react";
import type { EventDetail } from "@/lib/venue/events";
import { updateEventViaApi } from "@/lib/venue/events-client";
import { errorMessage } from "@/lib/venue/user-error";
import { todayIn } from "@/lib/date";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The same conditions as the server's (lib/venue/event-update.ts), as far as the form knows them. */
export function mayFixDate(event: EventDetail, now: number = Date.now()): boolean {
  return (
    now - new Date(event.created_at).getTime() < DAY_MS &&
    event.seatedCount === 0 &&
    !((event.deposit_paid ?? 0) > 0) &&
    !((event.amount_paid ?? 0) > 0)
  );
}

/** T1.3: an event typed with a past date by mistake is moved to the right day, with everything else as it is. */
export function WrongDateFix({ event, managerToken, onChanged, onClose }: { event: EventDetail; managerToken: string; onChanged: () => void; onClose: () => void }) {
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!date) {
      setError("Изберете датум.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await updateEventViaApi(
        event.id,
        {
          couple_names: event.couple_names,
          event_date: date,
          start_time: event.start_time?.slice(0, 5) ?? null,
          end_time: event.end_time?.slice(0, 5) ?? null,
          status: event.status,
          event_type: event.event_type,
          event_type_label: event.event_type_label ?? null,
          guest_count_estimate: event.guest_count_estimate,
          room_ids: event.room_ids,
          added_menu_ids: [],
          removed_menu_ids: [],
          seating_self_edit_enabled: event.seating_self_edit_enabled,
        },
        managerToken,
      );
      onChanged();
      onClose();
    } catch (err) {
      setError(errorMessage(err, "Датумот не се смени. Обидете се повторно."));
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="ev-fieldset" aria-label="Поправка на датумот">
      <p className="ev-hint" style={{ margin: "0 0 8px" }}>
        Погрешен датум? Настанот е внесен пред помалку од 24 часа, па датумот уште може да се поправи.
      </p>
      <div style={{ display: "flex", alignItems: "end", flexWrap: "wrap", gap: 8 }}>
        <div className="ev-field">
          <label className="lab-s" htmlFor="fix-event-date">
            Нов датум
          </label>
          <input id="fix-event-date" className="fld" type="date" min={todayIn()} value={date} onChange={(e) => setDate(e.target.value)} required />
        </div>
        <button type="submit" className="btn btn-ghost" disabled={saving}>
          {saving ? "Се зачувува..." : "Поправи датум"}
        </button>
      </div>
      {error ? <p role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "8px 0 0" }}>{error}</p> : null}
    </form>
  );
}
