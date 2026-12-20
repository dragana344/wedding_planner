"use client";

import { useState } from "react";
import { EARLY_DELETION_LABELS, EARLY_DELETION_REASONS, type EarlyDeletionReason } from "@/lib/admin/early-deletion";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import type { VenueDetail, OverrideRow } from "@/lib/admin/queries";
import type { FeatureMap } from "@/lib/entitlements/features";
import { planLosses, type PlanFeatures } from "@/lib/entitlements/plan-diff";
import { FeatureOverridesEditor } from "@/components/admin/FeatureOverridesEditor";
import { ConfirmTyped } from "@/components/admin/ConfirmTyped";
import { ActionButton } from "@/components/admin/ActionButton";
import {
  renameVenue,
  setVenuePlan,
  saveVenueOverride,
  signOutStaff,
  resetManagerPassword,
  deleteVenue,
  scheduleVenueDeletion,
  cancelVenueDeletion,
} from "@/app/admin/(panel)/venues/actions";
import { formatVenueDatePadded, todayIn } from "@/lib/date";
import { RETENTION_FACTS } from "@/lib/legal/facts";
import { MIN_PASSWORD_LENGTH } from "@/lib/security/password";
import { VenueBillingPanel } from "@/components/admin/VenueBillingPanel";
import { VenueRestrictionPanel } from "@/components/admin/VenueRestrictionPanel";

const VENUE_DELETION_DAYS = RETENTION_FACTS.exportWindowAfterEndDays;

// Full venue detail panels (task 3.3): rename, plan, feature overrides,
// staff support actions, billing and the restriction level (group E,
// decisions 1 and 4), and account deletion. Task 3.2 left
// this as a name-only stub; the venue detail page (app/admin/(panel)/
// venues/[id]/page.tsx) already passes every prop this needs.
export function VenueAdminPanels({
  venue,
  plans,
  overrides,
  features,
  today = todayIn(),
}: {
  venue: VenueDetail;
  plans: PlanOption[];
  overrides: OverrideRow[];
  features: FeatureMap;
  /** Skopje "YYYY-MM-DD" from the page, so the billing status matches the server's. */
  today?: string;
}) {
  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Основни</h2>
        </div>
        <RenameForm venueId={venue.id} initialName={venue.name} />
        {/* A venue has exactly one login account — this isn't a staff
            roster, just the one login's own facts and actions, so it lives
            here rather than in its own section. */}
        {venue.staff.length === 0 ? (
          <p className="s1-empty" style={{ padding: "0 20px 16px" }}>Нема најава за овој локал.</p>
        ) : (
          <table className="s1-tbl s1-cards">
            <thead>
              <tr>
                <th>Е-пошта (најава)</th>
                <th>Последна најава</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {venue.staff.map((s) => (
                <tr key={s.userId}>
                  <td data-label="Е-пошта (најава)" className="tc-main">{s.email}</td>
                  <td data-label="Последна најава">{s.lastSignInAt?.slice(0, 10) ?? "-"}</td>
                  <td>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {/* The password link is on the "Најава на локалот" panel,
                          which says whether the email went out. */}
                      {/* admin_sign_out_user only ends refresh tokens (0047); an
                          access token already issued to the browser keeps working
                          until it expires (≤1h), so the label must not promise an
                          instant sign-out. */}
                      <ActionButton
                        label="Одјави од сите уреди (во рок од 1 час)"
                        action={() => signOutStaff({ venueId: venue.id, userId: s.userId })}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Ниво</h2>
        </div>
        <PlanSelect venueId={venue.id} planId={venue.planId} plans={plans} />
      </section>

      <details className="panel adm-fold">
        <summary className="panel-h">
          <h2 className="panel-t">Функции</h2>
          <span className="muted">{overrides.length === 0 ? "Сè по нивото" : `Исклучоци: ${overrides.length}`}</span>
        </summary>
        <FeatureOverridesEditor scope="venue" features={features} overrides={overrides} onSave={(v) => saveVenueOverride({ venueId: venue.id, ...v })} />
      </details>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Менаџери</h2>
        </div>
        {venue.managers.length === 0 ? (
          <p className="s1-empty">Нема менаџери.</p>
        ) : (
          <table className="s1-tbl s1-cards">
            <thead>
              <tr>
                <th>Име</th>
                <th>Улога</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {venue.managers.map((m) => (
                <ManagerRow key={m.id} venueId={venue.id} manager={m} />
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Плаќање</h2>
        </div>
        <VenueBillingPanel venueId={venue.id} billingPeriod={venue.billingPeriod} paidUntil={venue.paidUntil} payments={venue.payments} today={today} />
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Ограничување</h2>
        </div>
        <VenueRestrictionPanel venueId={venue.id} level={venue.restriction} reason={venue.restrictionReason} restrictedAt={venue.restrictedAt} />
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Бришење</h2>
        </div>
        <DeleteVenuePanel venueId={venue.id} venueName={venue.name} scheduledFor={venue.deletionScheduledFor} />
      </section>
    </>
  );
}

function ManagerRow({ venueId, manager }: { venueId: string; manager: { id: string; name: string; isOwner: boolean } }) {
  // The admin types in whatever password the caller dictates over the
  // phone — a generated random string isn't practical to read out
  // character by character (app owner's call). Plain text, not a password
  // field: the admin is the one typing it, not authenticating with it.
  const [newPassword, setNewPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(`Стара лозинка на „${manager.name}“ престанува да важи и активните негови/нејзини најави на менаџер се прекинуваат. Продолжи?`)) return;
    setPending(true);
    setStatus(null);
    try {
      const result = await resetManagerPassword({ venueId, managerId: manager.id, newPassword });
      if (result.ok) {
        setIsError(false);
        setStatus("Лозинката е сменета.");
        setNewPassword("");
      } else {
        setIsError(true);
        setStatus(result.error);
      }
    } catch {
      // A failed request (network, server error) must not leave the row disabled.
      setIsError(true);
      setStatus("Акцијата не успеа. Обидете се повторно.");
    } finally {
      setPending(false);
    }
  }

  return (
    <tr>
      <td data-label="Име" className="tc-main">{manager.name}</td>
      <td data-label="Улога">{manager.isOwner ? "Сопственик" : "Менаџер"}</td>
      <td>
        <form onSubmit={submit} className="adm-inline-form" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="text"
            className="fld"
            placeholder="Нова лозинка"
            aria-label={`Нова лозинка за ${manager.name}`}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            minLength={MIN_PASSWORD_LENGTH}
            required
            disabled={pending}
          />
          <button type="submit" className="btn btn-ghost" disabled={pending}>
            Зачувај
          </button>
          {status ? <span className="muted" style={{ color: isError ? "var(--bad)" : undefined }}> {status}</span> : null}
        </form>
      </td>
    </tr>
  );
}

// 0172: deletion is scheduled 15 days ahead (the venue sees the date and is
// told to download its data); the daily retention cron does the deleting.
// "Избриши веднаш" exists only once a deletion is scheduled, behind the same
// typed-name confirmation plus a browser confirm.
function DeleteVenuePanel({ venueId, venueName, scheduledFor }: { venueId: string; venueName: string; scheduledFor: string | null }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState<EarlyDeletionReason | "">("");

  // Guards against a double submit: ConfirmTyped disables its own input and
  // button while `pending`, so a second click can't fire again before the
  // first request resolves.
  async function run(action: () => Promise<{ ok: boolean; error?: string }>, onDone: () => void) {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      if (result.ok) {
        onDone();
        return;
      }
      setError(result.error ?? "Акцијата не успеа.");
    } catch {
      setError("Акцијата не успеа. Обидете се повторно.");
    }
    setPending(false);
  }

  const refresh = () => {
    setPending(false);
    router.refresh();
  };
  const schedule = (typed: string) => void run(() => scheduleVenueDeletion({ venueId, confirmName: typed }), refresh);
  const cancel = () => void run(() => cancelVenueDeletion({ venueId }), refresh);
  const removeNow = (typed: string) => {
    if (!reason) {
      setError("Изберете причина за бришење пред рокот.");
      return;
    }
    if (!window.confirm("Локалот ќе биде избришан веднаш и трајно. Продолжи?")) return;
    void run(() => deleteVenue({ venueId, confirmName: typed, reason }), () => router.push("/admin/venues"));
  };

  return (
    <div style={{ padding: "0 20px 16px" }}>
      {scheduledFor ? (
        <>
          <p>
            Бришењето е закажано за <b>{formatVenueDatePadded(scheduledFor)}</b>. Дотогаш локалот работи нормално и гледа
            известување да ги преземе своите податоци.
          </p>
          <button type="button" className="btn btn-ghost" onClick={cancel} disabled={pending} style={{ marginBottom: 16 }}>
            Откажи бришење
          </button>
          <p className="muted">Избриши веднаш, без да се чека закажаниот датум. Ова не може да се врати.</p>
          <div style={{ marginBottom: 12 }}>
            <label className="lab-s" htmlFor="early-deletion-reason">
              Причина за бришење пред рокот
            </label>
            <select
              id="early-deletion-reason"
              className="fld"
              value={reason}
              onChange={(e) => setReason(e.target.value as EarlyDeletionReason | "")}
              disabled={pending}
            >
              <option value="">Изберете причина</option>
              {EARLY_DELETION_REASONS.map((r) => (
                <option key={r} value={r}>
                  {EARLY_DELETION_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <ConfirmTyped expected={venueName} label="Избриши веднаш" onConfirm={removeNow} pending={pending} />
        </>
      ) : (
        <>
          <p className="muted">
            Локалот ќе биде избришан за {VENUE_DELETION_DAYS} дена, со неговите простории, настани и сметките на вработените.
            Дотогаш бришењето може да се откаже.
          </p>
          <ConfirmTyped expected={venueName} label="Избриши локал" onConfirm={schedule} pending={pending} />
        </>
      )}
      {error ? <p className="auth-error">{error}</p> : null}
    </div>
  );
}

function RenameForm({ venueId, initialName }: { venueId: string; initialName: string }) {
  const [name, setName] = useState(initialName);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setStatus(null);
    const result = await attempt(() => renameVenue({ venueId, name }));
    setPending(false);
    setStatus(result.ok ? "Зачувано." : result.error);
  }

  return (
    <form onSubmit={submit} className="adm-inline-form" style={{ display: "flex", gap: 8, alignItems: "end", padding: "0 20px 16px" }}>
      <div>
        <label className="lab-s" htmlFor="venue-name">
          Име на локалот
        </label>
        <input id="venue-name" className="fld" value={name} onChange={(e) => setName(e.target.value)} required disabled={pending} />
      </div>
      <button type="submit" className="btn btn-gold" disabled={pending}>
        Зачувај
      </button>
      {status ? <span className="muted"> {status}</span> : null}
    </form>
  );
}

type PlanOption = { id: string; name: string; description: string | null; features: PlanFeatures };

function PlanSelect({ venueId, planId, plans }: { venueId: string; planId: string; plans: PlanOption[] }) {
  const [selected, setSelected] = useState(planId);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const description = plans.find((p) => p.id === selected)?.description;

  async function change(next: string) {
    const target = plans.find((p) => p.id === next);
    const losses = planLosses(plans.find((p) => p.id === selected)?.features ?? {}, target?.features ?? {});
    // The change is live for the venue and its couples at once.
    const question = [
      `Локалот преминува на ниво „${target?.name ?? ""}“ веднаш.`,
      losses.length > 0 ? `Губи: ${losses.join(", ")}.` : "Не губи ниту една функција.",
      "Продолжи?",
    ].join("\n\n");
    if (!window.confirm(question)) return;
    const before = selected;
    setSelected(next);
    setPending(true);
    setStatus(null);
    const result = await attempt(() => setVenuePlan({ venueId, planId: next }));
    setPending(false);
    // A refused change is not the venue's plan: show the one it still has.
    if (!result.ok) setSelected(before);
    setStatus(result.ok ? "Зачувано." : result.error);
  }

  return (
    <div style={{ padding: "0 20px 16px" }}>
      <label className="lab-s" htmlFor="venue-plan">
        Ниво
      </label>
      <select id="venue-plan" className="fld" value={selected} onChange={(e) => void change(e.target.value)} disabled={pending}>
        {plans.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {description ? (
        <p className="muted" style={{ margin: "8px 0 0", fontSize: "var(--fs-md)" }}>
          {description}
        </p>
      ) : null}
      {status ? <span className="muted"> {status}</span> : null}
    </div>
  );
}
