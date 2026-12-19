"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState } from "react";
import { LOCKED_MESSAGE } from "@/lib/entitlements/features";
import { VENUE_READ_ONLY_MESSAGE } from "@/lib/venue/restriction";
import { forgetManagerSession, keepManagerSession, readManagerSession } from "./manager-session";

export type VenueManagerSession = {
  token: string;
  managerName: string;
  expiresAt: string;
  isOwner: boolean;
  passwordResetNoticeAt: string | null;
};

// On the server there is no layout to run before.
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

type ManagerElevationValue = {
  managerName: string | null;
  isOwner: boolean;
  elevate: (name: string, password: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  deAuthorize: () => void;
  /** Later gating work reads this to attach the x-venue-manager-token header on gated requests. */
  token: string | null;
  /** Security review #4: set when support reset this manager's password
   * through the admin panel and not yet acknowledged. Null otherwise. */
  passwordResetNoticeAt: string | null;
  /** Acknowledges the notice server-side so it never shows again, then
   * clears it locally so the banner disappears without waiting for a
   * refresh/re-elevation. */
  dismissPasswordResetNotice: () => Promise<void>;
  /** The sign-in window every ManagerNote opens (ManagerLoginModal). */
  loginOpen?: boolean;
  openLogin?: () => void;
  closeLogin?: () => void;
};

// Exported so tests can pre-seed an elevated state via
// <ManagerElevationContext.Provider value={...}> directly, without going
// through the real elevate()/fetch flow — app code always uses
// ManagerElevationProvider below, never this raw context.
export const ManagerElevationContext = createContext<ManagerElevationValue | null>(null);

// Final review finding: the client never noticed when its elevation had
// quietly stopped being valid on the server (4-hour expiry, an admin reset,
// the manager being removed) — it kept showing "Менаџер: X" and gated
// buttons until the next action 403'd, which just looked like a random
// error. Gated fetches outside React (lib/venue/events-client.ts) and
// outside this provider's own tree can't call useManagerElevation(), so the
// mounted provider registers itself here; any 403 from a gated endpoint —
// wherever it's made — reports through this module-level hook instead of
// needing the token threaded back up to clear it.
let onElevationRejected: (() => void) | null = null;
/** `error` is the server's message. A 403 because the venue is read-only or
 * its plan lacks the feature says nothing about the token, so the manager
 * stays signed in. */
export function reportElevationRejected(error?: string | null): void {
  if (error === VENUE_READ_ONLY_MESSAGE || error === LOCKED_MESSAGE) return;
  onElevationRejected?.();
}

/** The manager signed in on this tab. Kept in sessionStorage for the venue
 * (manager-session.ts) so it survives a reload; never localStorage, and never
 * longer than the server honours it. */
export function ManagerElevationProvider({ venueName = "", children }: { venueName?: string; children: React.ReactNode }) {
  const [state, setSession] = useState<VenueManagerSession | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

  const setState = useCallback(
    (next: VenueManagerSession | null) => {
      setSession(next);
      if (next) keepManagerSession(venueName, next);
      else forgetManagerSession();
    },
    [venueName],
  );

  // After hydration (the server can't know it), before the page is painted.
  useBeforePaint(() => setSession(readManagerSession(venueName)), [venueName]);

  // Covers the common case (the 4-hour expiry just runs out) without
  // waiting for a gated action to fail first.
  useEffect(() => {
    if (!state) return;
    const msRemaining = new Date(state.expiresAt).getTime() - Date.now();
    if (msRemaining <= 0) {
      setState(null);
      return;
    }
    const id = setTimeout(() => setState(null), msRemaining);
    return () => clearTimeout(id);
  }, [state, setState]);

  // Covers the other ways elevation ends early on the server (an admin
  // reset, the manager being removed): any gated fetch that gets a 403
  // reports it here. No need to also call /deauthorize — a 403 already
  // means the server considers this token dead.
  useEffect(() => {
    onElevationRejected = () => setState(null);
    return () => {
      onElevationRejected = null;
    };
  }, [setState]);

  const elevate = useCallback(async (name: string, password: string) => {
    let response: Response;
    try {
      response = await fetch("/api/venue/managers/elevate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password }),
      });
    } catch {
      // Offline, DNS failure, aborted request — fetch itself rejects rather
      // than resolving with a non-ok response; without this the rejection
      // propagated out of elevate() uncaught (final review finding I-2).
      return { ok: false as const, error: "Најавата како менаџер не успеа. Проверете ја интернет-врската." };
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) return { ok: false as const, error: data?.error ?? "Најавата како менаџер не успеа." };
    setState({
      token: data.token,
      managerName: data.managerName,
      expiresAt: data.expiresAt,
      isOwner: Boolean(data.isOwner),
      passwordResetNoticeAt: data.passwordResetNoticeAt ?? null,
    });
    return { ok: true as const };
  }, [setState]);

  const dismissPasswordResetNotice = useCallback(async () => {
    if (!state) return;
    const token = state.token;
    // Optimistic: drop it from view immediately rather than waiting on the
    // network round trip — worst case (the request fails) it can reappear
    // next elevation, same as never having dismissed it.
    setState({ ...state, passwordResetNoticeAt: null });
    try {
      await fetch("/api/venue/managers/password-reset-notice/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
    } catch {
      // Best-effort — see deAuthorize's identical rationale above.
    }
  }, [state, setState]);

  const deAuthorize = useCallback(() => {
    if (state) {
      // Best-effort, fire-and-forget: the token is already being dropped
      // from state below regardless of whether this call ever lands. Wraps
      // the fetch() call itself, not just its promise, in try/catch — a
      // bare `fetch(...).catch(...)` throws synchronously, uncaught, if
      // fetch itself throws instead of returning a rejected promise (same
      // class of bug as elevate()'s own network-failure fix, final review
      // finding).
      (async () => {
        try {
          await fetch("/api/venue/managers/deauthorize", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: state.token }),
          });
        } catch {
          // Nothing to do — the token drops from this tab's state either way.
        }
      })();
    }
    setState(null);
  }, [state, setState]);

  const openLogin = useCallback(() => setLoginOpen(true), []);
  const closeLogin = useCallback(() => setLoginOpen(false), []);

  return (
    <ManagerElevationContext.Provider
      value={{
        managerName: state?.managerName ?? null,
        isOwner: state?.isOwner ?? false,
        token: state?.token ?? null,
        passwordResetNoticeAt: state?.passwordResetNoticeAt ?? null,
        elevate,
        deAuthorize,
        dismissPasswordResetNotice,
        loginOpen,
        openLogin,
        closeLogin,
      }}
    >
      {children}
    </ManagerElevationContext.Provider>
  );
}

export function useManagerElevation(): ManagerElevationValue {
  const ctx = useContext(ManagerElevationContext);
  if (!ctx) throw new Error("useManagerElevation must be used within ManagerElevationProvider");
  return ctx;
}

/** The manager token for a gated request, or null — also outside the provider (a screen rendered on its own). */
export function useManagerToken(): string | null {
  return useContext(ManagerElevationContext)?.token ?? null;
}
