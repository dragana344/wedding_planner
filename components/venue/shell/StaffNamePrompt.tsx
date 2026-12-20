"use client";

import { useState } from "react";
import { Modal } from "@/components/venue/dashboard/Modal";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { useStaffName } from "@/components/venue/shell/useStaffName";
import { STAFF_NAME_MAX, STAFF_NAME_REQUIRED_ERROR, normalizeStaffName } from "@/lib/venue/staff-name";

// Decision 6: what plain staff do without a manager login carries their
// name. One small shared piece: the "Како: Марко (промени)" line, and a
// dialog that asks only when this device has no name yet (or on промени).

export function StaffNameDialog({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = normalizeStaffName(value);
    if (!name) {
      setError(STAFF_NAME_REQUIRED_ERROR);
      return;
    }
    onSubmit(name);
  }
  return (
    <Modal title="Вашето име" onClose={onCancel}>
      <form onSubmit={submit} noValidate>
        <div className="rw-field">
          <label htmlFor="staff-name">
            Вашето име <span className="req">*</span>
          </label>
          <input
            id="staff-name"
            className="fld"
            autoFocus
            autoComplete="off"
            maxLength={STAFF_NAME_MAX}
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "staff-name-error" : undefined}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        <p className="ev-hint" style={{ margin: "6px 0 10px" }}>
          Се запишува кој ја направил промената. Се памети на овој уред.
        </p>
        {error ? (
          <p id="staff-name-error" role="alert" style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: "0 0 10px" }}>
            {error}
          </p>
        ) : null}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Откажи
          </button>
          <button type="submit" className="btn btn-gold">
            Продолжи
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "Како: Марко (промени)", or a prompt to enter a name when the device has none. */
export function StaffNameLine({ name, onChange }: { name: string; onChange: () => void }) {
  return (
    <p className="staff-as" style={{ fontSize: "var(--fs-md)", margin: 0 }}>
      {name ? (
        <>
          Како: <b>{name}</b>{" "}
          <button type="button" className="linkish" onClick={onChange} style={{ background: "none", border: 0, padding: 0, color: "var(--gold-text)", cursor: "pointer", font: "inherit" }}>
            (промени)
          </button>
        </>
      ) : (
        <button type="button" className="linkish" onClick={onChange} style={{ background: "none", border: 0, padding: 0, color: "var(--gold-text)", cursor: "pointer", font: "inherit" }}>
          Внесете го вашето име
        </button>
      )}
    </p>
  );
}

/**
 * For a screen with staff actions: `withName(action)` runs the action with
 * the name to send — null under a manager login (the manager's name is
 * used), the remembered name, or, when there is none, after asking for it.
 * Render `line` near the actions and `dialog` anywhere.
 */
export function useStaffNameGate() {
  const { managerName } = useManagerElevation();
  const [name, setName] = useStaffName();
  const [asking, setAsking] = useState<{ then?: (name: string) => void } | null>(null);

  function withName(action: (staffName: string | null) => void): void {
    if (managerName) action(null);
    else if (name) action(name);
    else setAsking({ then: action });
  }

  const line = managerName ? null : <StaffNameLine name={name} onChange={() => setAsking({})} />;
  const dialog = asking ? (
    <StaffNameDialog
      initial={name}
      onCancel={() => setAsking(null)}
      onSubmit={(next) => {
        setName(next);
        setAsking(null);
        asking.then?.(next);
      }}
    />
  ) : null;

  return { staffName: managerName ? null : name || null, withName, line, dialog };
}
