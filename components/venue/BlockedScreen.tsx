import { formatVenueDatePadded } from "@/lib/date";
import { BlockedExport } from "./BlockedExport";
import { SignOutLink } from "./onboarding/SignOutLink";

// Admin spec D8: shown by app/venue/layout.tsx instead of the panel for a
// blocked venue's staff. Renders standalone (no PanelShell), so it carries
// its own "vp" ancestor class — panel.css's .panel/.muted rules are scoped
// under .vp.
//
// Group E decision 4: the owner's data export (owner password, POST
// /api/venue/privacy/export) and the support tickets stay reachable here —
// the panel's Поставки and Поддршка are out of reach while blocked. 0172:
// when the admin has also scheduled the venue's deletion, the date is shown
// too.
export function BlockedScreen({
  reason,
  deletionScheduledFor,
  hasOwner = false,
  support,
}: {
  reason?: string | null;
  deletionScheduledFor?: string | null;
  /** The venue has an owner manager login; without one the export goes through us. */
  hasOwner?: boolean;
  /** The venue's support tickets (SupportTicketPanel), under the message. */
  support?: React.ReactNode;
}) {
  return (
    <div className="vp" style={{ minHeight: "100vh", display: "grid", placeItems: "center", alignContent: "center", gap: 16, padding: 24 }}>
      <section className="panel" style={{ maxWidth: 520, padding: 32, textAlign: "center" }}>
        <b style={{ fontSize: "var(--fs-xl)" }}>Пристапот е привремено оневозможен.</b>
        <p className="muted" style={{ marginTop: 8 }}>
          За повеќе информации контактирајте нè преку страницата за контакт.
        </p>
        {reason ? (
          <p className="muted" style={{ marginTop: 8 }}>
            {reason}
          </p>
        ) : null}
        <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--line)", textAlign: "left" }}>
          {deletionScheduledFor ? (
            <p role="alert" style={{ margin: "0 0 12px" }}>
              Сметката на локалот ќе биде избришана на <b>{formatVenueDatePadded(deletionScheduledFor)}</b>. Преземете ги вашите податоци
              пред тоа.
            </p>
          ) : (
            <p style={{ margin: "0 0 12px" }}>Вашите податоци можете да ги преземете и сега.</p>
          )}
          {hasOwner ? (
            <BlockedExport />
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              За преземање на податоците контактирајте нè преку страницата за контакт.
            </p>
          )}
        </div>
        <div style={{ marginTop: 16, textAlign: "center" }}>
          <SignOutLink />
        </div>
      </section>
      {support ? <div style={{ width: "100%", maxWidth: 960 }}>{support}</div> : null}
    </div>
  );
}
