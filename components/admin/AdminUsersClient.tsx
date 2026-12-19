"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { attempt } from "@/components/admin/attempt";
import { addAdminUser, removeAdminUser } from "@/app/admin/(panel)/admins/actions";
import type { AddedAdmin, AdminUser } from "@/lib/admin/admin-users-core";
import { dmy } from "@/lib/admin/inspect-format";

// /admin/admins: the list of admins, "Додади администратор" (the address
// typed twice, then the one-time password shown once with a copy button,
// like "Нов локал") and removing one (never yourself, never the last one).
export function AdminUsersClient({ admins, currentAdminId }: { admins: AdminUser[]; currentAdminId: string }) {
  return (
    <>
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Администратори ({admins.length})</h2>
        </div>
        <table className="s1-tbl s1-cards">
          <thead>
            <tr>
              <th>Е-пошта</th>
              <th>Додаден</th>
              <th>Последна најава</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {admins.map((a) => (
              <AdminRow key={a.id} admin={a} isSelf={a.id === currentAdminId} isLast={admins.length <= 1} />
            ))}
          </tbody>
        </table>
      </section>
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Додади администратор</h2>
        </div>
        <AddAdminForm />
      </section>
    </>
  );
}

function AdminRow({ admin, isSelf, isLast }: { admin: AdminUser; isSelf: boolean; isLast: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setPending(true);
    setError(null);
    const result = await attempt(() => removeAdminUser({ userId: admin.id }));
    setPending(false);
    setConfirming(false);
    if (!result.ok) setError(result.error);
    else router.refresh();
  }

  return (
    <tr>
      <td data-label="Е-пошта" className="tc-main">
        {admin.email}
        {isSelf ? <span className="muted"> (вие)</span> : null}
      </td>
      <td data-label="Додаден">{dmy(admin.createdAt)}</td>
      <td data-label="Последна најава">{admin.lastSignInAt ? dmy(admin.lastSignInAt) : "—"}</td>
      <td>
        {isSelf || isLast ? null : confirming ? (
          <span role="alertdialog" aria-label={`Отстрани ${admin.email}`} style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span>Ќе го изгуби пристапот до админ панелот веднаш.</span>
            <button type="button" className="btn btn-ghost" style={{ color: "var(--bad)" }} disabled={pending} onClick={() => void remove()}>
              {pending ? "Се отстранува..." : "Да, отстрани"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setConfirming(false)}>
              Откажи
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
            Отстрани
          </button>
        )}
        {error ? (
          <span className="muted" role="alert">
            {" "}
            {error}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

function AddAdminForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<AddedAdmin | null>(null);
  const same = email.trim() !== "" && email.trim().toLowerCase() === confirmEmail.trim().toLowerCase();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const result = await attempt(() => addAdminUser({ email, confirmEmail }));
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setAdded(result.data);
    setEmail("");
    setConfirmEmail("");
    router.refresh();
  }

  if (added) return <AddedAdminCard added={added} onDone={() => setAdded(null)} />;

  return (
    <form onSubmit={submit} style={{ display: "grid", gap: 10, padding: "0 20px 16px" }}>
      <p className="muted" style={{ margin: 0 }}>
        Администраторот гледа и менува сè: сите локали, настани, нивоа и пораки. Додавајте само луѓе од вашиот тим.
      </p>
      <div className="adm-inline-form" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end" }}>
        <div>
          <label className="lab-s" htmlFor="new-admin-email">
            Е-пошта
          </label>
          <input id="new-admin-email" className="fld" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={320} required disabled={pending} />
        </div>
        <div>
          <label className="lab-s" htmlFor="new-admin-confirm">
            Повторете ја е-поштата за потврда
          </label>
          <input
            id="new-admin-confirm"
            className="fld"
            type="email"
            value={confirmEmail}
            onChange={(e) => setConfirmEmail(e.target.value)}
            maxLength={320}
            required
            disabled={pending}
            autoComplete="off"
          />
        </div>
        <button type="submit" className="btn btn-gold" disabled={pending || !same}>
          {pending ? "Се додава..." : "Додади администратор"}
        </button>
      </div>
      {error ? (
        <p className="muted" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      ) : null}
    </form>
  );
}

function AddedAdminCard({ added, onDone }: { added: AddedAdmin; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(added.password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div role="status" style={{ display: "grid", gap: 10, padding: "0 20px 16px" }}>
      <p style={{ margin: 0 }}>
        <b>{added.email}</b> е администратор.
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span className="lab-s">Лозинка за најава:</span>
        <code style={{ fontSize: 15, userSelect: "all" }}>{added.password}</code>
        <button type="button" className="btn btn-ghost" onClick={() => void copy()}>
          {copied ? "Копирано" : "Копирај"}
        </button>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Лозинката се прикажува само сега — испратете ја на сигурен начин.
        {added.emailSent ? " Испратена е и е-пошта со линк за поставување лозинка." : " Е-поштата со линк не беше испратена."}
      </p>
      <div>
        <button type="button" className="btn btn-ghost" onClick={onDone}>
          Готово
        </button>
      </div>
    </div>
  );
}
