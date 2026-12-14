import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, waitFor, cleanup } from "@testing-library/react";

// The Supabase client is a separate chunk, so it can fail to arrive (weak
// signal, or a tab from before a deploy). The reader must still get an answer.
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => {
  throw new Error("chunk failed");
});

import { AuthLinkHandler } from "@/components/AuthLinkHandler";

beforeEach(() => replace.mockReset());
afterEach(() => {
  cleanup();
  window.history.replaceState({}, "", "/");
});

describe("AuthLinkHandler when the client chunk fails to load", () => {
  it.each(["/?code=abc", "/#access_token=t&type=recovery"])("%s: goes to link-expired once", async (url) => {
    window.history.replaceState({}, "", url);
    render(<AuthLinkHandler />);
    await waitFor(() => expect(replace.mock.calls).toEqual([["/auth/link-expired"]]));
  });

  it("does nothing after unmount", async () => {
    window.history.replaceState({}, "", "/?code=abc");
    const { unmount } = render(<AuthLinkHandler />);
    unmount();
    await new Promise((r) => setTimeout(r, 50));
    expect(replace).not.toHaveBeenCalled();
  });
});
