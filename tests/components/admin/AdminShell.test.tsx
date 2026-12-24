import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { AdminShell } from "@/components/admin/AdminShell";
import { ADMIN_NAV } from "@/components/admin/nav";

let pathname = "/admin";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/supabase/client", () => ({ createBrowserSupabaseClient: () => ({ auth: { signOut: vi.fn() } }) }));

// The address bar of the admin host has no "/admin" in front ("/venues"), and
// a click in the menu gives the long form ("/admin/venues"): the same page
// must be named and marked the same way in both.
describe("admin menu: which page is open", () => {
  const pages = ADMIN_NAV.map((item) => ({ ...item, short: item.href.slice("/admin".length) || "/" }));

  function open(at: string) {
    pathname = at;
    render(<AdminShell>x</AdminShell>);
    const menu = screen.getByRole("navigation", { name: "Главна навигација" });
    return within(menu).getAllByRole("link", { current: "page" }).map((link) => link.getAttribute("href"));
  }

  it.each(pages)("$label, opened from the menu at $href", ({ href, label }) => {
    expect(open(href)).toEqual([href]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(label);
  });

  it.each(pages)("$label, opened directly at $short", ({ short, href, label }) => {
    expect(open(short)).toEqual([href]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(label);
  });
});
