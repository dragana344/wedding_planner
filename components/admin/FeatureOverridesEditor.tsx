"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import { FEATURES, type FeatureKey, type FeatureMap } from "@/lib/entitlements/features";
import type { OverrideRow } from "@/lib/admin/queries";
import type { ActionResult } from "@/lib/admin/actions";

type Save = (v: { featureKey: FeatureKey; enabled: boolean | null; limitOverride: boolean; limitValue: number | null; note: string | null }) => Promise<ActionResult<null>>;

// Editor for one scope's feature overrides (spec §4.3): venue scope covers
// every feature (its overrides are the fallback for events that carry none
// of their own), event scope only the event-level ones.
export function FeatureOverridesEditor({
  scope,
  features,
  overrides,
  onSave,
}: {
  scope: "venue" | "event";
  features: FeatureMap;
  overrides: OverrideRow[];
  onSave: Save;
}) {
  const rows = FEATURES.filter((f) => scope === "venue" || f.scope === "event");
  return (
    <table className="s1-tbl s1-cards">
      <thead>
        <tr>
          <th>Функција</th>
          <th>Важи сега</th>
          <th>Исклучок</th>
          <th>Лимит</th>
          <th>Белешка</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {rows.map((f) => (
          <OverrideRowEditor key={f.key} def={f} resolved={features[f.key]} current={overrides.find((o) => o.featureKey === f.key)} onSave={onSave} />
        ))}
      </tbody>
    </table>
  );
}

function OverrideRowEditor({
  def,
  resolved,
  current,
  onSave,
}: {
  def: (typeof FEATURES)[number];
  resolved: { enabled: boolean; limit: number | null };
  current?: OverrideRow;
  onSave: Save;
}) {
  const [mode, setMode] = useState(current?.enabled === true ? "on" : current?.enabled === false ? "off" : "inherit");
  const [limitOverride, setLimitOverride] = useState(current?.limitOverride ?? false);
  const [limit, setLimit] = useState(current?.limitValue?.toString() ?? "");
  const [note, setNote] = useState(current?.note ?? "");
  const [status, setStatus] = useState<string | null>(null);
  // Phones only: the edit fields stay folded until "Уреди" (CSS ignores it on wider screens).
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const router = useRouter();
  // The note belongs to the exception: "Од нивото" without its own limit
  // removes the exception, and the note with it.
  const isException = mode !== "inherit" || limitOverride;

  const was = { mode: current?.enabled === true ? "on" : current?.enabled === false ? "off" : "inherit", own: current?.limitOverride ?? false, limit: current?.limitValue?.toString() ?? "", note: current?.note ?? "" };
  const changed = mode !== was.mode || limitOverride !== was.own || (limitOverride && limit !== was.limit) || (isException && note !== was.note);

  async function save() {
    setPending(true);
    setStatus(null);
    const result = await attempt(() =>
      onSave({
        featureKey: def.key,
        enabled: mode === "inherit" ? null : mode === "on",
        limitOverride,
        limitValue: limitOverride && limit !== "" ? Number(limit) : null,
        note: isException ? note.trim() || null : null,
      })
    );
    setPending(false);
    if (result.ok && !isException) setNote("");
    setStatus(!result.ok ? result.error : isException ? "Зачувано." : "Важи нивото, без исклучок.");
    // Without this, "Важи сега" and the resolved limit — both computed
    // server-side and passed down as props — stay stale until a manual
    // reload, even though the save itself succeeded.
    if (result.ok) router.refresh();
  }

  // Switch features are simply on/off (green/red). A limit feature that's
  // on is further split: an actual numeric cap is "limited" (yellow) —
  // distinct from both "off entirely" (red) and "on with no cap" (green).
  const statusVariant = !resolved.enabled ? "p-bad" : def.kind === "limit" && resolved.limit !== null ? "p-warn" : "p-ok";
  const statusLabel = !resolved.enabled
    ? "Заклучено"
    : def.kind === "limit"
      ? resolved.limit !== null
        ? `Ограничено · ${resolved.limit}`
        : "Без лимит"
      : "Отклучено";

  return (
    <tr className={`ov-row${open ? " is-open" : ""}`}>
      <td data-label="Функција" className="tc-main">{def.label}</td>
      <td data-label="Важи сега">
        <span className={`ov-state ${statusVariant}`}>{statusLabel}</span>
        {current ? <span className="pill p-info ov-flag">Исклучок</span> : null}
        <button type="button" className="btn btn-ghost ov-edit" aria-expanded={open} onClick={() => setOpen((v) => !v)} aria-label={`Уреди ${def.label}`}>
          {open ? "Затвори" : "Уреди"}
        </button>
      </td>
      <td data-label="Исклучок" className="ov-detail">
        <select className="fld" aria-label={def.label} value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="inherit">Од нивото</option>
          <option value="on">Отклучи</option>
          <option value="off">Заклучи</option>
        </select>
      </td>
      <td data-label="Лимит" className="ov-detail">
        {def.kind === "limit" ? (
          <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" aria-label={`Промени лимит за ${def.label}`} checked={limitOverride} onChange={(e) => setLimitOverride(e.target.checked)} />
            <input
              className="fld"
              type="number"
              min={0}
              aria-label={`Лимит за ${def.label}`}
              placeholder="без лимит"
              disabled={!limitOverride}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              style={{ width: 134 }}
            />
          </span>
        ) : null}
      </td>
      <td data-label="Белешка" className="ov-detail">
        {isException ? <input className="fld" aria-label={`Белешка за ${def.label}`} value={isException ? note : ""} onChange={(e) => setNote(e.target.value)} maxLength={1000} disabled={!isException || pending} /> : null}
      </td>
      <td className="ov-detail">
        {changed ? (
          <button type="button" className="btn btn-gold btn-s" disabled={pending} onClick={() => void save()} aria-label={`Зачувај ${def.label}`}>
            Зачувај
          </button>
        ) : null}
        {status ? <span className="muted"> {status}</span> : null}
      </td>
    </tr>
  );
}
