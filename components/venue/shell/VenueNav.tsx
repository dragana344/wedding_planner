"use client";

import Link from "next/link";
import { Icon } from "./Icon";
import { NAV_ITEMS, type NavItem } from "./nav";
import { NavGroup, groupNav } from "@/components/shared/PanelTop";
import { useManagerElevation } from "./ManagerElevationContext";
import type { FeatureKey } from "@/lib/entitlements/features";

/** What a nav item's count badge counts, for screen readers. */
const BADGE_NOUN: Record<string, string> = {
  "/venue/events": "настани со промени",
  "/venue/support": "нови пораки од парови",
};

/** How the menu on phones and upright tablets is divided. */
const MENU_GROUPS = [
  { label: "Секој ден", hrefs: ["/venue", "/venue/reservations", "/venue/calendar", "/venue/events"] },
  { label: "Локалот", hrefs: ["/venue/clients", "/venue/menus", "/venue/tables", "/venue/reports"] },
  { label: "Помош и поставки", hrefs: ["/venue/notifications", "/venue/support", "/venue/settings"] },
];

/**
 * Rendered inside <ManagerElevationProvider> (PanelShell can't read the
 * context itself — the provider doesn't exist yet during PanelShell's own
 * render). Items tagged requiresElevation are dropped from the list
 * entirely rather than shown locked, so plain staff never see them.
 */
export function VenueNav({
  activeHref,
  isLocked,
  badges,
  dots,
}: {
  activeHref: string;
  isLocked: (feature?: FeatureKey) => boolean;
  badges?: Partial<Record<string, number>>;
  /** Plain unseen-dot (no count) on nav items, keyed by href — same marker
   * the couple's own nav uses (.unseen-dot), for a quieter "something's new
   * here" signal than a count badge. */
  dots?: Partial<Record<string, boolean>>;
}) {
  const { managerName, isOwner } = useManagerElevation();

  const visibleItems = NAV_ITEMS.filter((item: NavItem) => {
    if (item.requiresElevation === "owner") return isOwner;
    if (item.requiresElevation === "manager") return Boolean(managerName);
    return true;
  });

  return (
    <nav className="nav" aria-label="Главна навигација">
      {groupNav(visibleItems, MENU_GROUPS).map((group) => (
        <NavGroup key={group.label} label={group.label}>
          {group.items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              data-tour={item.href}
              style={item.style}
              className={[
                item.href === activeHref ? "on" : "",
                item.ready ? "" : "soon",
              ].filter(Boolean).join(" ")}
              aria-current={item.href === activeHref ? "page" : undefined}
              data-locked={isLocked(item.feature) ? "true" : undefined}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {(badges?.[item.href] ?? 0) > 0 ? (
                <span className="nav-badge" aria-label={`${badges?.[item.href]} ${BADGE_NOUN[item.href] ?? "нови"}`}>
                  {badges?.[item.href]}
                </span>
              ) : dots?.[item.href] ? (
                <>
                  <span className="unseen-dot" aria-hidden="true" />
                  <span className="sr-only"> (има нови известувања)</span>
                </>
              ) : null}
              {item.ready ? null : <span className="soon-tag">Наскоро</span>}
              {item.ready && isLocked(item.feature) ? (
                <>
                  <span aria-hidden="true" style={{ marginLeft: 4 }}>
                    🔒
                  </span>
                  <span className="sr-only"> (заклучено)</span>
                </>
              ) : null}
            </Link>
          ))}
        </NavGroup>
      ))}
    </nav>
  );
}
