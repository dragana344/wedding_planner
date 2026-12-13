import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor, cleanup } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";

// Characterization of the email-link handler (AUTH): which URLs make it touch
// Supabase, and the order of its redirect calls. Written on the old code, kept
// green through the lazy-load change.
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));

type AuthCb = (event: string) => void;
const state = {
  cb: null as AuthCb | null,
  unsubscribe: vi.fn(),
  unsubscribed: false,
  session: null as unknown,
  getSession: null as null | (() => Promise<unknown>),
  created: 0,
  calls: [] as string[],
};
vi.mock("@/lib/supabase/client", () => ({
  createBrowserSupabaseClient: () => {
    state.created++;
    state.calls.push("create");
    return {
      auth: {
        onAuthStateChange: (cb: AuthCb) => {
          state.calls.push("subscribe");
          state.cb = cb;
          return { data: { subscription: { unsubscribe: state.unsubscribe } } };
        },
        getSession: () => {
          state.calls.push("getSession");
          return state.getSession ? state.getSession() : Promise.resolve({ data: { session: state.session } });
        },
      },
    };
  },
}));

import { AuthLinkHandler } from "@/components/AuthLinkHandler";

function at(url: string) {
  window.history.replaceState({}, "", url);
}
// A real subscription stops delivering once unsubscribed.
const emit = (event: string) => {
  if (!state.unsubscribed) state.cb!(event);
};
const flush = () => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  replace.mockReset();
  state.cb = null;
  state.unsubscribed = false;
  state.unsubscribe = vi.fn(() => {
    state.unsubscribed = true;
  });
  state.session = null;
  state.getSession = null;
  state.created = 0;
  state.calls = [];
});
afterEach(() => {
  cleanup();
  at("/");
});

describe("AuthLinkHandler", () => {
  it("plain URL: no client, no redirect", async () => {
    at("/venue?tab=x");
    render(<AuthLinkHandler />);
    await flush();
    expect(state.created).toBe(0);
    expect(replace).not.toHaveBeenCalled();
  });

  it("error in the query: redirects to link-expired without a client", async () => {
    at("/?error_code=otp_expired");
    render(<AuthLinkHandler />);
    await flush();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/auth/link-expired");
    expect(state.created).toBe(0);
  });

  it("error in the hash: redirects to link-expired without a client", async () => {
    at("/#error_description=denied");
    render(<AuthLinkHandler />);
    await flush();
    expect(replace).toHaveBeenCalledWith("/auth/link-expired");
    expect(state.created).toBe(0);
  });

  it("error wins over a code in the same URL", async () => {
    at("/?code=abc&error_code=otp_expired");
    render(<AuthLinkHandler />);
    await flush();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/auth/link-expired");
    expect(state.created).toBe(0);
  });

  it("?code with a session: client is created, subscribed, then session read; no redirect", async () => {
    at("/?code=abc");
    state.session = { user: {} };
    render(<AuthLinkHandler />);
    await waitFor(() => expect(state.calls).toEqual(["create", "subscribe", "getSession"]));
    await flush();
    expect(replace).not.toHaveBeenCalled();
  });

  it("?code without a session: link-expired", async () => {
    at("/?code=abc");
    render(<AuthLinkHandler />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/link-expired"));
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("#access_token without a session: link-expired", async () => {
    at("/#access_token=t&type=signup");
    render(<AuthLinkHandler />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/auth/link-expired"));
    expect(state.created).toBe(1);
  });

  it("recovery event goes to /reset-password, and a later empty session does not add link-expired", async () => {
    at("/#access_token=t&type=recovery");
    let release!: (v: unknown) => void;
    state.getSession = () => new Promise((r) => (release = r));
    render(<AuthLinkHandler />);
    await waitFor(() => expect(state.cb).not.toBeNull());
    emit("SIGNED_IN");
    expect(replace).not.toHaveBeenCalled();
    emit("PASSWORD_RECOVERY");
    expect(replace).toHaveBeenCalledWith("/reset-password");
    await waitFor(() => expect(state.calls).toContain("getSession"));
    release({ data: { session: null } });
    await flush();
    expect(replace.mock.calls).toEqual([["/reset-password"]]);
  });

  it("unmount unsubscribes once the exchange has started", async () => {
    at("/?code=abc");
    state.session = { user: {} };
    const { unmount } = render(<AuthLinkHandler />);
    await waitFor(() => expect(state.cb).not.toBeNull());
    unmount();
    expect(state.unsubscribe).toHaveBeenCalledTimes(1);
    // events after unmount are ignored
    emit("PASSWORD_RECOVERY");
    expect(replace).not.toHaveBeenCalled();
  });

  it("unmount while the session read is pending: no recovery redirect afterwards", async () => {
    at("/?code=abc");
    let release!: (v: unknown) => void;
    state.getSession = () => new Promise((r) => (release = r));
    const { unmount } = render(<AuthLinkHandler />);
    await waitFor(() => expect(state.calls).toContain("getSession"));
    unmount();
    emit("PASSWORD_RECOVERY");
    expect(replace).not.toHaveBeenCalled();
    release({ data: { session: { user: {} } } });
    await flush();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("AuthLinkHandler weight", () => {
  it("unmount before the client chunk arrives: nothing is created or redirected", async () => {
    at("/?code=abc");
    const { unmount } = render(<AuthLinkHandler />);
    unmount();
    await flush();
    expect(state.created).toBe(0);
    expect(replace).not.toHaveBeenCalled();
  });

  it("does not import the Supabase client statically (keeps supabase-js out of the shared layout chunk)", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../components/AuthLinkHandler.tsx"), "utf8");
    expect(src).not.toMatch(/^\s*import\b[^;]*supabase/m);
    expect(src).toMatch(/import\(\s*["']@\/lib\/supabase\/client["']\s*\)/);
  });
});
