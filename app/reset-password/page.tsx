"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { GENERIC_ERROR } from "@/lib/auth-messages";
import { MIN_PASSWORD_LENGTH, PASSWORD_LENGTH_HINT } from "@/lib/security/password";
import { isRecoverySession } from "@/lib/auth/recovery";
import { adminUrlFrom } from "@/lib/admin/host";
import { setAdminFirstPassword } from "@/app/admin/first-password/actions";
import { resetPassword } from "./actions";

/**
 * "checking" until the emailed link's session is ready; "refused" for a
 * session opened with the password (a signed-in employee) or none at all.
 * The server decides again when the password is saved (./actions.ts).
 */
type Access = "checking" | "refused" | "allowed";

export default function ResetPasswordPage() {
  const [access, setAccess] = useState<Access>("checking");
  const [newPassword, setNewPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const supabase = createBrowserSupabaseClient();
      // Waits for a `?code=` link to be exchanged for its session.
      const { data: user } = await supabase.auth.getUser();
      const { data: claims } = await supabase.auth.getClaims();
      const allowed = user.user?.app_metadata?.must_change_password === true || isRecoverySession(claims?.claims);
      if (!cancelled) setAccess(allowed ? "allowed" : "refused");
    })().catch(() => {
      if (!cancelled) setAccess("refused");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      await savePassword();
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setIsSubmitting(false);
    }
  }

  /** The admin panel lives on its own address and needs its own sign-in there. */
  async function openAdmin(supabase: SupabaseClient) {
    const url = adminUrlFrom(window.location);
    if (url !== "/admin") await supabase.auth.signOut({ scope: "local" });
    window.location.href = url;
  }

  async function savePassword() {
    const supabase = createBrowserSupabaseClient();
    // A venue the admin just opened ("Нов локал") whose owner followed the
    // emailed link instead of signing in with the generated password: save
    // through the first-login route, so the "set your own password" flag is
    // cleared as well and the panel doesn't ask a second time.
    const { data: before } = await supabase.auth.getUser();
    // The same for an admin added from the panel (group E): the admin panel's
    // own first-password action sets it and clears the flag.
    if (before.user?.app_metadata?.must_change_password === true && before.user.app_metadata.role === "platform_admin") {
      const result = await setAdminFirstPassword({ password: newPassword });
      if (!result.ok) {
        setError(result.error ?? GENERIC_ERROR);
        return;
      }
      await openAdmin(supabase);
      return;
    }
    if (before.user?.app_metadata?.must_change_password === true) {
      const response = await fetch("/api/venue/first-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? GENERIC_ERROR);
        return;
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/venue";
      return;
    }
    const result = await resetPassword({ password: newPassword });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    // This page is shared by both the venue and admin "forgot password" flows.
    // A hard navigation, not router.push: a client-side transition right after
    // an auth-state change can race ahead of the auth SDK's cookie write.
    if (result.admin) {
      await openAdmin(supabase);
      return;
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/venue";
  }

  return (
    <AuthScreen
      theme="landing"
      eyebrow="Панел за управување"
      tagline="Управувајте со вашиот локал и настаните, сè на едно место."
      title="Нова лозинка"
    >
      {access === "checking" ? (
        <p className="auth-status" role="status">
          Се проверува линкот...
        </p>
      ) : access === "refused" ? (
        <>
          <p className="auth-error" role="alert">
            Нова лозинка се поставува само преку линкот од е-пошта. Побарајте нов линк со „Заборавена лозинка?“ на страницата за најава.
          </p>
          <Link href="/login" className="auth-link">
            Кон најава
          </Link>
        </>
      ) : (
        <form onSubmit={handleSubmit}>
          <div className="auth-field">
            <label className="lab-s" htmlFor="reset-new-password">
              Нова лозинка
            </label>
            <input
              id="reset-new-password"
              className="fld"
              placeholder="Нова лозинка"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={MIN_PASSWORD_LENGTH}
              aria-describedby="reset-password-hint"
              required
            />
            <p id="reset-password-hint" className="ev-hint" style={{ margin: "4px 0 0" }}>
              {PASSWORD_LENGTH_HINT}
            </p>
          </div>
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={isSubmitting} className="btn btn-gold" style={{ width: "100%", justifyContent: "center" }}>
            {isSubmitting ? "Се зачувува..." : "Зачувај лозинка"}
          </button>
        </form>
      )}
    </AuthScreen>
  );
}
