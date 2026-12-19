"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import {
  saveAccountEmail,
  saveAccountPassword,
  saveCoupleSeatingSelfEdit,
  saveLayoutLockPassword,
  saveRsvpDeadlineDays,
  saveVenueName,
} from "@/lib/venue/settings-client";
import { DEFAULT_RSVP_DEADLINE_DAYS, RSVP_DEADLINE_DAYS_MAX } from "@/lib/rsvp-deadline";
import { confirmationMatches } from "@/lib/privacy/confirm";
import { VenueProfileForm } from "@/components/venue/dashboard/VenueProfileForm";
import { BrandColorForm } from "@/components/venue/dashboard/BrandColorForm";
import { errorMessage } from "@/lib/venue/user-error";
import { useManagerElevation, reportElevationRejected } from "@/components/venue/shell/ManagerElevationContext";
import { ManagersSection } from "./ManagersSection";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_ERROR } from "@/lib/security/password";
import { ManagerNote } from "@/components/venue/shell/ManagerNote";
import { forgetManagerSession } from "@/components/venue/shell/manager-session";

type SettingsData = {
  venueName: string;
  email: string;
  profile?: { address: string | null; phone: string | null; contactEmail?: string | null; website?: string | null; logoUrl: string | null };
  branding?: { color: string | null; enabled: boolean };
  coupleSeatingSelfEditEnabled: boolean;
  /** 0180: guests can answer until this many days before the event. */
  rsvpDeadlineDays?: number;
};

async function fetchSettingsData(managerToken: string, signal?: AbortSignal): Promise<SettingsData> {
  const res = await fetch("/api/venue/settings", { headers: { "x-venue-manager-token": managerToken }, signal });
  if (!res.ok) {
    if (res.status === 403) reportElevationRejected();
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "Поставките не можеа да се вчитаат.");
  }
  return res.json();
}

export function SettingsClient() {
  const router = useRouter();
  const { isOwner, token: managerToken } = useManagerElevation();
  const readOnly = useReadOnly();

  const [data, setData] = useState<SettingsData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [venueName, setVenueName] = useState("");
  const [venueNameStatus, setVenueNameStatus] = useState<string | null>(null);
  const [isSavingVenueName, setIsSavingVenueName] = useState(false);

  const [email, setEmail] = useState("");
  const [emailStatus, setEmailStatus] = useState<string | null>(null);
  const [isSavingEmail, setIsSavingEmail] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [isSavingPassword, setIsSavingPassword] = useState(false);

  const [newLayoutPassword, setNewLayoutPassword] = useState("");
  const [layoutPasswordStatus, setLayoutPasswordStatus] = useState<string | null>(null);
  const [isSavingLayoutPassword, setIsSavingLayoutPassword] = useState(false);

  const [selfEditEnabled, setSelfEditEnabled] = useState(true);
  const [selfEditStatus, setSelfEditStatus] = useState<string | null>(null);
  const [isSavingSelfEdit, setIsSavingSelfEdit] = useState(false);

  const [deadlineDays, setDeadlineDays] = useState(String(DEFAULT_RSVP_DEADLINE_DAYS));
  const [deadlineStatus, setDeadlineStatus] = useState<string | null>(null);
  const [isSavingDeadline, setIsSavingDeadline] = useState(false);

  const [isSigningOut, setIsSigningOut] = useState(false);

  // DATA-006: data export and account deletion.
  const [savedVenueName, setSavedVenueName] = useState("");
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState<string | null>(null);
  const canDeleteAccount = confirmationMatches(deleteConfirm, savedVenueName);

  useEffect(() => {
    if (!isOwner || !managerToken) {
      setData(null);
      setLoadError(null); // a stale failure must not greet the next login
      return;
    }
    const controller = new AbortController();
    fetchSettingsData(managerToken, controller.signal)
      .then((d) => {
        setData(d);
        setVenueName(d.venueName);
        setSavedVenueName(d.venueName);
        setEmail(d.email);
        setSelfEditEnabled(d.coupleSeatingSelfEditEnabled);
        setDeadlineDays(String(d.rsvpDeadlineDays ?? DEFAULT_RSVP_DEADLINE_DAYS));
      })
      .catch((err) => {
        if (err?.name === "AbortError") return; // superseded by a newer token
        setLoadError(err instanceof Error ? err.message : "Поставките не можеа да се вчитаат.");
      });
    return () => controller.abort();
  }, [isOwner, managerToken]);

  // The deletion banner links to #podatoci, but the section only renders once
  // the settings load, after the browser's own jump to the hash.
  useEffect(() => {
    if (data && window.location.hash === "#podatoci") document.getElementById("podatoci")?.scrollIntoView();
  }, [data]);

  async function handleSaveVenueName(e: React.FormEvent) {
    e.preventDefault();
    setVenueNameStatus(null);
    setIsSavingVenueName(true);
    try {
      await saveVenueName(venueName, managerToken);
      setSavedVenueName(venueName);
      setVenueNameStatus("Зачувано.");
      // The sidebar and top bar get the name from the server layout.
      router.refresh();
    } catch (err) {
      setVenueNameStatus(errorMessage(err, "Не успеа зачувувањето. Обидете се повторно."));
    } finally {
      setIsSavingVenueName(false);
    }
  }

  async function handleSaveEmail(e: React.FormEvent) {
    e.preventDefault();
    setEmailStatus(null);
    setIsSavingEmail(true);
    try {
      await saveAccountEmail(email, managerToken);
      setEmailStatus("Проверете го инбоксот за да ја потврдите новата е-пошта.");
    } catch (err) {
      setEmailStatus(errorMessage(err, "Не успеа менувањето на е-поштата. Обидете се повторно."));
    } finally {
      setIsSavingEmail(false);
    }
  }

  async function handleSavePassword(e: React.FormEvent) {
    e.preventDefault();
    setPasswordStatus(null);
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordStatus(PASSWORD_LENGTH_ERROR);
      return;
    }
    setIsSavingPassword(true);
    try {
      await saveAccountPassword(newPassword, managerToken);
      setPasswordStatus("Лозинката е сменета.");
      setNewPassword("");
    } catch (err) {
      setPasswordStatus(errorMessage(err, "Не успеа менувањето на лозинката. Обидете се повторно."));
    } finally {
      setIsSavingPassword(false);
    }
  }

  async function handleSaveLayoutLockPassword(e: React.FormEvent) {
    e.preventDefault();
    setLayoutPasswordStatus(null);
    setIsSavingLayoutPassword(true);
    try {
      await saveLayoutLockPassword(newLayoutPassword, managerToken);
      setLayoutPasswordStatus("Зачувано.");
      setNewLayoutPassword("");
    } catch (err) {
      setLayoutPasswordStatus(errorMessage(err, "Не успеа зачувувањето. Обидете се повторно."));
    } finally {
      setIsSavingLayoutPassword(false);
    }
  }

  async function handleToggleSelfEdit(enabled: boolean) {
    setSelfEditStatus(null);
    setIsSavingSelfEdit(true);
    try {
      await saveCoupleSeatingSelfEdit(enabled, managerToken);
      setSelfEditEnabled(enabled);
      setSelfEditStatus("Зачувано.");
    } catch (err) {
      setSelfEditStatus(errorMessage(err, "Не успеа зачувувањето. Обидете се повторно."));
    } finally {
      setIsSavingSelfEdit(false);
    }
  }

  async function handleSaveDeadline(e: React.FormEvent) {
    e.preventDefault();
    setDeadlineStatus(null);
    const days = Number(deadlineDays);
    if (!Number.isInteger(days) || days < 0 || days > RSVP_DEADLINE_DAYS_MAX) {
      setDeadlineStatus(`Внесете број на денови од 0 до ${RSVP_DEADLINE_DAYS_MAX}.`);
      return;
    }
    setIsSavingDeadline(true);
    try {
      await saveRsvpDeadlineDays(days, managerToken);
      setDeadlineStatus("Зачувано.");
    } catch (err) {
      setDeadlineStatus(errorMessage(err, "Не успеа зачувувањето. Обидете се повторно."));
    } finally {
      setIsSavingDeadline(false);
    }
  }

  // SEC-017: "global" revokes every refresh token of this user, so other
  // browsers and devices lose access once their current access token expires.
  async function handleSignOut(scope: "local" | "global") {
    setIsSigningOut(true);
    const supabase = createBrowserSupabaseClient();
    forgetManagerSession();
    await supabase.auth.signOut({ scope });
    // A hard navigation, not router.push: same reasoning as the other
    // sign-outs — a client-side transition right after signOut() can race
    // ahead of the auth SDK's cookie clear.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/login";
  }

  async function handleExport() {
    setExportStatus(null);
    setIsExporting(true);
    try {
      const res = await fetch("/api/venue/privacy/export", {
        headers: managerToken ? { "x-venue-manager-token": managerToken } : undefined,
      });
      if (!res.ok) {
        if (res.status === 403) reportElevationRejected();
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? "Не успеа преземањето на податоците.");
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `podatoci-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportStatus(errorMessage(err, "Не успеа преземањето на податоците."));
    } finally {
      setIsExporting(false);
    }
  }

  async function handleDeleteAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!canDeleteAccount) return;
    setDeleteStatus(null);
    setIsDeletingAccount(true);
    try {
      const res = await fetch("/api/venue/privacy/delete-account", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(managerToken ? { "x-venue-manager-token": managerToken } : {}),
        },
        body: JSON.stringify({ confirm: deleteConfirm }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        if (res.status === 403) reportElevationRejected(body?.error);
        throw new Error(body?.error ?? "Не успеа бришењето на сметката.");
      }
      // The auth user is gone; clear the local session cookie too.
      forgetManagerSession();
      await createBrowserSupabaseClient().auth.signOut({ scope: "local" }).catch(() => undefined);
      // A hard navigation, not router.push: same reasoning as the other
      // sign-outs — a client-side transition right after signOut() can race
      // ahead of the auth SDK's cookie clear.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/login";
    } catch (err) {
      setDeleteStatus(errorMessage(err, "Не успеа бришењето на сметката."));
      setIsDeletingAccount(false);
    }
  }

  if (!isOwner) {
    return (
      <div className="wrap">
        <ManagerNote className="muted">Оваа страница е достапна само за сопственикот.</ManagerNote>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="wrap">
        {loadError ? (
          <p role="alert" style={{ padding: 24 }}>{loadError}</p>
        ) : (
          <p className="muted" style={{ padding: 24 }}>Се вчитува...</p>
        )}
      </div>
    );
  }

  return (
    <div className="wrap">
      {/* A read-only venue sees its settings but can't change them (contents: the panels keep .wrap's layout). */}
      <fieldset disabled={readOnly} style={{ display: "contents" }}>
      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Име на локалот</h2>
        </div>
        <form onSubmit={handleSaveVenueName} className="ev-form" style={{ padding: "16px 20px" }}>
          <div className="ev-field ev-field-wide">
            <label className="lab-s" htmlFor="settings-venue-name">
              Име
            </label>
            <input
              id="settings-venue-name"
              className="fld"
              value={venueName}
              onChange={(e) => setVenueName(e.target.value)}
              required
            />
          </div>
          {venueNameStatus ? <p className="muted" style={{ margin: 0 }}>{venueNameStatus}</p> : null}
          <button type="submit" className="btn btn-gold" disabled={isSavingVenueName}>
            {isSavingVenueName ? "Се зачувува..." : "Зачувај"}
          </button>
        </form>
      </section>

      {data.profile ? (
        <section className="panel">
          <div className="panel-h">
            <h2 className="panel-t">Профил на локалот</h2>
          </div>
          <div style={{ padding: 20 }}>
            <VenueProfileForm managerToken={managerToken} address={data.profile.address} phone={data.profile.phone} contactEmail={data.profile.contactEmail ?? null} website={data.profile.website ?? null} logoUrl={data.profile.logoUrl} />
          </div>
        </section>
      ) : null}

      {data.branding ? (
        <section className="panel">
          <div className="panel-h">
            <h2 className="panel-t">Брендирање</h2>
          </div>
          <div style={{ padding: 20 }}>
            <BrandColorForm managerToken={managerToken} color={data.branding.color} enabled={data.branding.enabled} />
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Е-пошта</h2>
        </div>
        <form onSubmit={handleSaveEmail} className="ev-form" style={{ padding: "16px 20px" }}>
          <div className="ev-field ev-field-wide">
            <label className="lab-s" htmlFor="settings-email">
              Е-пошта
            </label>
            <input
              id="settings-email"
              className="fld"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          {emailStatus ? <p className="muted" style={{ margin: 0 }}>{emailStatus}</p> : null}
          <button type="submit" className="btn btn-gold" disabled={isSavingEmail}>
            {isSavingEmail ? "Се зачувува..." : "Зачувај"}
          </button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Лозинка</h2>
        </div>
        <form onSubmit={handleSavePassword} className="ev-form" style={{ padding: "16px 20px" }}>
          <div className="ev-field ev-field-wide">
            <label className="lab-s" htmlFor="settings-password">
              Нова лозинка
            </label>
            <input
              id="settings-password"
              className="fld"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={MIN_PASSWORD_LENGTH}
              required
            />
          </div>
          {passwordStatus ? <p className="muted" style={{ margin: 0 }}>{passwordStatus}</p> : null}
          <button type="submit" className="btn btn-gold" disabled={isSavingPassword}>
            {isSavingPassword ? "Се зачувува..." : "Зачувај"}
          </button>
        </form>
      </section>

      <ManagersSection />

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Распоред на седење</h2>
        </div>
        <div className="ev-form" style={{ padding: "16px 20px" }}>
          <label className="ev-check">
            <input
              type="checkbox"
              checked={selfEditEnabled}
              onChange={(e) => handleToggleSelfEdit(e.target.checked)}
              disabled={isSavingSelfEdit}
            />
            Паровите можат сами да го уредуваат својот распоред на седење
          </label>
          <p className="ev-hint" style={{ margin: 0 }}>
            Кога е исклучено, парот гледа само преглед на тековниот распоред и порака да контактира со локалот — важи
            за сите настани со полн капацитет, освен ако конкретен настан има свое поставување во уредувањето на
            настанот.
          </p>
          {selfEditStatus ? <p className="muted" style={{ margin: 0 }}>{selfEditStatus}</p> : null}
        </div>
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Одговори на гостите</h2>
        </div>
        <form onSubmit={handleSaveDeadline} className="ev-form" style={{ padding: "16px 20px" }}>
          <div className="ev-field">
            <label className="lab-s" htmlFor="settings-rsvp-deadline">
              Рок за одговор на гостите (дена пред настанот)
            </label>
            <input
              id="settings-rsvp-deadline"
              className="fld"
              type="number"
              inputMode="numeric"
              min={0}
              max={RSVP_DEADLINE_DAYS_MAX}
              value={deadlineDays}
              onChange={(e) => setDeadlineDays(e.target.value)}
              required
            />
          </div>
          <p className="ev-hint" style={{ margin: 0 }}>
            По рокот поканата не прима нови одговори, а парот сè уште може сам да внесува одговори. Важи за сите
            настани, освен ако конкретен настан има свој датум во уредувањето на настанот.
          </p>
          {deadlineStatus ? <p className="muted" style={{ margin: 0 }}>{deadlineStatus}</p> : null}
          <button type="submit" className="btn btn-gold" disabled={isSavingDeadline}>
            {isSavingDeadline ? "Се зачувува..." : "Зачувај"}
          </button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Лозинка за заклучување на распоредот</h2>
        </div>
        <form onSubmit={handleSaveLayoutLockPassword} className="ev-form" style={{ padding: "16px 20px" }}>
          <div className="ev-field ev-field-wide">
            <label className="lab-s" htmlFor="settings-layout-password">
              Нов код за заклучување на распоредот
            </label>
            <input
              id="settings-layout-password"
              className="fld"
              type="password"
              value={newLayoutPassword}
              onChange={(e) => setNewLayoutPassword(e.target.value)}
              minLength={4}
              required
            />
          </div>
          <p className="ev-hint">Оваа лозинка се бара за отклучување на ѕидови, столбови и врати во уредувачот на распоред.</p>
          {layoutPasswordStatus ? <p className="muted" style={{ margin: 0 }}>{layoutPasswordStatus}</p> : null}
          <button type="submit" className="btn btn-gold" disabled={isSavingLayoutPassword}>
            {isSavingLayoutPassword ? "Се зачувува..." : "Зачувај"}
          </button>
        </form>
      </section>

      </fieldset>

      <section className="panel" id="podatoci">
        <div className="panel-h">
          <h2 className="panel-t">Податоци и приватност</h2>
        </div>
        <div className="ev-form" style={{ padding: "16px 20px" }}>
          <p className="ev-hint" style={{ margin: 0 }}>
            Преземете ги податоците на вашиот локал: настани, парови и резервации. Личните податоци на гостите и содржината од планирањето на младенците (белешки, буџет, чеклиста, програма, покана) ги чуваат младенците и не се во овој извоз.
          </p>
          {exportStatus ? <p className="muted" style={{ margin: 0 }}>{exportStatus}</p> : null}
          <button type="button" className="btn btn-ghost" onClick={handleExport} disabled={isExporting}>
            {isExporting ? "Се подготвува..." : "Преземи ги податоците"}
          </button>
        </div>
        <form onSubmit={handleDeleteAccount} className="ev-form" style={{ padding: "0 20px 16px" }}>
          <p className="ev-hint" style={{ margin: 0 }}>
            Бришењето на сметката трајно ги брише локалот, сите настани, гости, резервации, фотографии и најавите на
            вработените. Ова не може да се врати.
          </p>
          <div className="ev-field ev-field-wide">
            <label className="lab-s" htmlFor="settings-delete-confirm">
              За потврда, внесете го името на локалот: <b>{savedVenueName}</b>
            </label>
            <input
              id="settings-delete-confirm"
              className="fld"
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              autoComplete="off"
            />
          </div>
          {deleteStatus ? <p style={{ color: "var(--bad)", fontSize: 13.5, margin: 0 }}>{deleteStatus}</p> : null}
          <button
            type="submit"
            className="btn btn-ghost"
            style={{ color: "var(--bad)" }}
            disabled={readOnly || !canDeleteAccount || isDeletingAccount}
          >
            <Icon name="trash" size="sm" /> {isDeletingAccount ? "Се брише..." : "Избриши ја сметката"}
          </button>
        </form>
      </section>

      <section className="panel">
        <div style={{ padding: "16px 20px", display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <button
            type="button"
            onClick={() => handleSignOut("local")}
            disabled={isSigningOut}
            className="btn btn-ghost"
            style={{ color: "var(--bad)" }}
          >
            <Icon name="left" size="sm" /> {isSigningOut ? "Се одјавува..." : "Одјави се"}
          </button>
          <button
            type="button"
            onClick={() => handleSignOut("global")}
            disabled={isSigningOut}
            className="btn btn-ghost"
          >
            Одјави се од сите уреди
          </button>
          <p className="ev-hint" style={{ margin: 0, flexBasis: "100%" }}>
            „Одјави се од сите уреди“ ги прекинува најавите на другите компјутери и телефони (најдоцна за еден час).
          </p>
        </div>
      </section>
    </div>
  );
}
