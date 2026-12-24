"use client";

import { use, useState } from "react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { GENERIC_ERROR } from "@/lib/auth-messages";
import { ACCESS_CLOSED_MESSAGE, ACCESS_CLOSED_REASON } from "@/lib/couple/access";

export default function CoupleLoginPage({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  // proxy.ts sends a closed event's session here with ?reason=closed.
  const { reason } = use(searchParams);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(reason === ACCESS_CLOSED_REASON ? ACCESS_CLOSED_MESSAGE : null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/couple/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!response.ok) {
        const { error: message } = await response.json();
        setError(message ?? GENERIC_ERROR);
        return;
      }
      // A hard navigation, not router.push: same reasoning as the venue and
      // admin logins — a client-side transition right after the session
      // cookie is set can race ahead of it in a way a real navigation can't.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = "/couple";
    } catch {
      setError(GENERIC_ERROR);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthScreen
      eyebrow="Вашиот настан"
      tagline="Планирајте ги вашата агенда, гости, мени, буџет и распоред - сè на едно место."
      title="Најавете се на вашиот настан"
    >
      <form onSubmit={handleSubmit}>
        <div className="auth-field">
          <label className="lab-s" htmlFor="couple-login-username">
            Корисничко име
          </label>
          <input
            id="couple-login-username"
            className="fld"
            placeholder="Корисничко име"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>
        <div className="auth-field">
          <label className="lab-s" htmlFor="couple-login-password">
            Лозинка
          </label>
          <input
            id="couple-login-password"
            className="fld"
            placeholder="Лозинка"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error ? <p className="auth-error">{error}</p> : null}
        <button type="submit" disabled={isSubmitting} className="btn btn-gold" style={{ width: "100%", justifyContent: "center" }}>
          {isSubmitting ? "Се најавува..." : "Најави се"}
        </button>
        {/* Group D 4a: there is no self-service reset — the venue issues a new password. */}
        <p className="auth-status" style={{ margin: "16px 0 0", textAlign: "center" }}>
          Ја заборавивте лозинката? Јавете се во локалот - тие можат да ви дадат нова.
        </p>
      </form>
    </AuthScreen>
  );
}
