"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconSprite } from "@/components/venue/shell/IconSprite";
import { Icon } from "@/components/venue/shell/Icon";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import type { AdminBadgeCounts } from "@/lib/admin/queries";
import { ADMIN_NAV, matchAdminNav } from "./nav";
import { useDrawer } from "@/components/venue/shell/useDrawer";
import { NavGroup, TopAlert, TopMenuButton, groupNav } from "@/components/shared/PanelTop";

/** How the menu on phones and upright tablets is divided. */
const MENU_GROUPS = [
  { label: "Секој ден", hrefs: ["/admin", "/admin/venues", "/admin/events", "/admin/messages", "/admin/support"] },
  { label: "Понуда", hrefs: ["/admin/plans", "/admin/pricing", "/admin/vendors"] },
  { label: "Систем", hrefs: ["/admin/audit", "/admin/admins", "/admin/system"] },
];

export function AdminShell({ children, badges }: { children: React.ReactNode; badges?: AdminBadgeCounts }) {
  const pathname = usePathname();
  // On the admin host the address bar shows "/venues" while links and the
  // nav use "/admin/venues" (proxy.ts rewrites one to the other), so a page
  // opened directly or refreshed has no "/admin" prefix to match on. The slash
  // matters: "/admins" is the administrators' page, not a path under "/admin".
  const hasPrefix = pathname === "/admin" || pathname.startsWith("/admin/");
  const active = matchAdminNav(hasPrefix ? pathname : `/admin${pathname === "/" ? "" : pathname}`);

  const { open: drawerOpen, toggle: toggleDrawer, close: closeDrawer, drawerRef, buttonRef } = useDrawer();
  const moreDot = ADMIN_NAV.some((i) => i.badge && i.badge !== "inbox" && (badges?.[i.badge] ?? 0) > 0);

  async function signOut() {
    await createBrowserSupabaseClient().auth.signOut({ scope: "local" });
    // A hard navigation, not router.push: same reasoning as the venue
    // AccountMenu's sign-out — a client-side transition right after
    // signOut() can race ahead of the auth SDK's cookie clear.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = "/admin/login";
  }

  return (
    <div className="vp app vp-admin">
      <IconSprite />

      <aside id="panel-nav" ref={drawerRef} className={`side${drawerOpen ? " open" : ""}`}>
        <div className="brand">
          <svg className="mark" width="40" height="40" viewBox="0 0 42 42" aria-hidden>
            <path d="M21 4 34 15.5 21 38 8 15.5 21 4Z" fill="#E0B44E" />
            <path d="M21 4 34 15.5H8L21 4Z" fill="#F2D48A" />
            <path d="M21 38 8 15.5h26L21 38Z" fill="#C9992F" />
            <path d="M21 4 15 15.5 21 38l6-22.5L21 4Z" fill="#F6E3AF" opacity=".55" />
          </svg>
          <div>
            <div className="brand-name">Каде си?</div>
            <div className="brand-sub">Админ панел</div>
          </div>
        </div>

        <nav className="nav" aria-label="Главна навигација">
          {groupNav(ADMIN_NAV, MENU_GROUPS).map((group) => (
            <NavGroup key={group.label} label={group.label}>
              {group.items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  style={item.style}
                  className={item.href === active.href ? "on" : ""}
                  aria-current={item.href === active.href ? "page" : undefined}
                >
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                  {item.badge && badges && badges[item.badge] > 0 ? (
                    <span className="nav-badge">
                      {badges[item.badge]}
                    </span>
                  ) : null}
                </Link>
              ))}
            </NavGroup>
          ))}
        </nav>
        {/* Up to 900px (app/panel-top.css): there the top bar has no room for it. */}
        <div className="side-out">
          <button type="button" className="btn btn-ghost" onClick={signOut}>
            Одјави се
          </button>
        </div>
      </aside>

      {drawerOpen && <div className="scrim" onClick={closeDrawer} aria-hidden />}

      <div className="main">
        <header className="top">
          <div className="top-lead">
            <TopMenuButton open={drawerOpen} dot={moreDot} onClick={toggleDrawer} buttonRef={buttonRef} />
            <div className="title-wrap">
              <h1 className="page-title">{active.label}</h1>
            </div>
          </div>
          <TopAlert href="/admin/messages" icon="msg" label="Пораки и барања" count={badges?.inbox} />
          <div className="meta">
            <div className="meta-item">
              <button type="button" className="btn btn-ghost" onClick={signOut}>
                Одјави се
              </button>
            </div>
          </div>
        </header>

        {children}
      </div>

    </div>
  );
}
