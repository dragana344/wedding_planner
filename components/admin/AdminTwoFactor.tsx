"use client";

import { useEffect, useRef, useState } from "react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { SignOutLink } from "@/components/venue/onboarding/SignOutLink";
import { authErrorMessage, GENERIC_ERROR } from "@/lib/auth-messages";

type Factor = { id: string; qr?: string; secret?: string };

const NOT_ENABLED =
  "Двостепената најава не е вклучена во Supabase. Вклучете ја: Authentication → Multi-Factor → TOTP, па освежете ја страницата.";

/**
 * The admin's second step: the 6-digit code from an authenticator app. An
 * account without one (`enrolled` false) first gets the QR code to add it.
 */
export function AdminTwoFactor({ enrolled }: { enrolled: boolean }) {
  const [factor, setFactor] = useState<Factor | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    // Once per visit: every enrol call creates a new factor.
    if (started.current) return;
    started.current = true;
    void (async () => {
      const { mfa } = createBrowserSupabaseClient().auth;
      const { data: factors, error: listError } = await mfa.listFactors();
      if (listError) throw listError;
      if (enrolled) {
        const verified = factors.totp[0];
        if (!verified) throw new Error("no verified factor");
        setFactor({ id: verified.id });
        return;
      }
      // A set-up that was started and never finished is replaced.
      for (const old of factors.all.filter((f) => f.status === "unverified")) await mfa.unenroll({ factorId: old.id });
      const { data, error: enrollError } = await mfa.enroll({ factorType: "totp", issuer: "Каде си?", friendlyName: "Админ панел" });
      if (enrollError) throw enrollError;
      setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    })().catch((err: { code?: string; message?: string }) => {
      setError(err?.code === "mfa_totp_enroll_not_enabled" ? NOT_ENABLED : authErrorMessage(err));
    });
  }, [enrolled]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!factor) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const { error: verifyError } = await createBrowserSupabaseClient().auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: code.replace(/\s/g, ""),
      });
      if (verifyError) {
        setError(authErrorMessage(verifyError));
        setCode("");
        return;
      }
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/admin";
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthScreen
      eyebrow="Админ"
      tagline="Управување со платформата."
      title="Двостепена најава"
      subtitle={
        enrolled
          ? "Внесете го шестцифрениот код од апликацијата за автентикација."
          : "Скенирајте го кодот со апликација за автентикација (Google Authenticator, Microsoft Authenticator, 1Password), па внесете го шестцифрениот код."
      }
    >
      {factor?.qr ? (
        <div className="auth-field">
          {/* eslint-disable-next-line @next/next/no-img-element -- an inline SVG from Auth, nothing to optimise */}
          <img src={factor.qr} alt="QR-код за апликацијата за автентикација" width={180} height={180} style={{ background: "#fff", padding: 8, borderRadius: 8 }} />
          <p className="ev-hint" style={{ margin: "8px 0 0", overflowWrap: "anywhere" }}>
            Ако не можете да скенирате, внесете го овој клуч: <code>{factor.secret}</code>
          </p>
        </div>
      ) : null}
      <form onSubmit={handleSubmit}>
        <div className="auth-field">
          <label className="lab-s" htmlFor="admin-2fa-code">
            Код
          </label>
          <input
            id="admin-2fa-code"
            className="fld"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
        </div>
        {error ? (
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={isSubmitting || !factor} className="btn btn-gold" style={{ width: "100%", justifyContent: "center" }}>
          {isSubmitting ? "Се проверува..." : "Потврди"}
        </button>
      </form>
      <SignOutLink loginPath="/admin/login" />
    </AuthScreen>
  );
}
