"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import { IconSprite } from "@/components/venue/shell/IconSprite";
import { LogoutButton } from "@/components/couple/LogoutButton";
import { LockedContent } from "@/components/entitlements/LockedBanner";
import type { FeatureKey } from "@/lib/entitlements/features";
import { useDrawer } from "@/components/venue/shell/useDrawer";
import { BottomTabBar } from "@/components/shared/BottomTabBar";
import { buildCoupleNavItems, matchCoupleNavItem, COUPLE_NAV_GROUP_LABELS, COUPLE_SUPPORT_HREF, type CoupleNavDots } from "./nav";
import { useHash } from "@/components/couple/steps/useHash";
import { formatMkDate } from "@/lib/date";
import { BrandMark } from "@/components/venue/shell/BrandMark";
import type { BrandVars } from "@/lib/venue/brand-palette";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";
import { CoupleAccessBanner, CoupleVenueReadOnlyBanner } from "./CoupleAccessBanner";
import type { CoupleAccessPhase } from "@/lib/couple/access";

export function CoupleShell({
  coupleNames,
  eventDate,
  rooms,
  lockedFeatures = [],
  dots,
  brand,
  access,
  theme,
  children,
}: {
  /** The hosting venue's logo and accent colour (0087), when its plan includes branding. */
  brand?: { logoUrl: string | null; vars: BrandVars | null };
  coupleNames: string;
  eventDate: string;
  rooms: { id: string; name: string }[];
  /** Feature keys the couple's plan does not include (admin dashboard spec
   * §4.4). Locks the matching nav items and shows LockedBanner on their
   * pages. Defaults to none locked, so existing callers keep working. */
  lockedFeatures?: FeatureKey[];
  /** Sections with something new for the couple. */
  dots?: CoupleNavDots;
  /** The access life cycle (group A task 2): "memories" makes the panel
   * read-only and shows the banner. Defaults to active, nothing shown. */
  access?: { phase: Exclude<CoupleAccessPhase, "closed">; end: string; cancelled: boolean; isWedding: boolean; venueReadOnly?: boolean };
  /** The couple's colour theme: its --ct-* values, and whether it replaces the gold family (not ivory/gold). */
  theme?: { vars: Record<string, string>; recolor: boolean };
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mini, setMini] = useState(false);
  const { open: drawerOpen, toggle: toggleDrawer, close: closeDrawer, drawerRef, buttonRef } = useDrawer();
  const navItems = buildCoupleNavItems(rooms, dots);
  const active = matchCoupleNavItem(pathname, navItems, useHash());
  // The page itself, whatever its #hash: what is locked and which tab is lit
  // (#reminder on Гости must not lock the guest list when only reminders are).
  const page = matchCoupleNavItem(pathname, navItems);
  // Поддршка is the card under the nav, not a row in it.
  const sideItems = navItems.filter((i) => i.href !== COUPLE_SUPPORT_HREF);
  // The page's own title (h1) is in the page; the bar says whose event it is.
  // Почетна opens with the names in large type, so there the bar names the section.
  const heading = pathname === "/couple" ? { title: "Почетна", subtitle: "Преглед на вашиот настан" } : { title: coupleNames, subtitle: "Вашиот настан" };
  const isLocked = (feature?: FeatureKey) => Boolean(feature && lockedFeatures.includes(feature));
  const tabHrefs = [
    { href: "/couple", label: "Почетна" },
    { href: "/couple/guests", label: "Гости" },
    ...(rooms[0] ? [{ href: `/couple/seating/${rooms[0].id}`, label: "Распоред" }] : []),
    { href: "/couple/budget", label: "Буџет" },
  ];
  const tabs = tabHrefs.flatMap(({ href, label }) => {
    const item = navItems.find((i) => i.href === href);
    return item ? [{ href, label, icon: item.icon, active: page?.href === href, dot: item.dot }] : [];
  });
  const moreDot = navItems.some((i) => i.dot && !tabs.some((t) => t.href === i.href));

  return (
    <div
      className={`vp app${mini ? " mini" : ""}${theme ? " cs-themed" : ""}`}
      data-cs-recolor={theme ? String(theme.recolor) : undefined}
      style={(theme || brand?.vars ? { ...brand?.vars, ...theme?.vars } : undefined) as React.CSSProperties | undefined}
    >
      <IconSprite />

      <button
        className="side-toggle"
        type="button"
        onClick={() => setMini((v) => !v)}
        aria-label={mini ? "Прошири мени" : "Собери мени"}
        aria-expanded={!mini}
      >
        <Icon name={mini ? "right" : "left"} size="sm" />
      </button>

      <aside id="panel-nav" ref={drawerRef} className={`side${drawerOpen ? " open" : ""}`}>

        <div className="brand">
          <BrandMark logoUrl={brand?.logoUrl} />
          <div>
            <div className="brand-name">{coupleNames}</div>
            <div className="brand-sub">ВАШИОТ НАСТАН</div>
          </div>
        </div>

        <nav className="nav" aria-label="Главна навигација">
          {sideItems.map((item, index) => {
            const showGroupLabel = item.group && item.group !== sideItems[index - 1]?.group;
            return (
              <Fragment key={item.href}>
                {showGroupLabel ? <div className="nav-sec">{COUPLE_NAV_GROUP_LABELS[item.group!]}</div> : null}
                <Link
                  href={item.href}
                  className={[
                    item.href === active?.href ? "on" : "",
                    item.ready ? "" : "soon",
                  ].filter(Boolean).join(" ")}
                  aria-current={item.href === active?.href ? "page" : undefined}
                  data-locked={isLocked(item.feature) ? "true" : undefined}
                >
                  {item.step ? (
                    <b className="nav-step" aria-hidden="true">
                      {item.step}
                    </b>
                  ) : (
                    <Icon name={item.icon} />
                  )}
                  <span>{item.label}</span>
                  {item.dot ? (
                    <>
                      <span className="unseen-dot" aria-hidden="true" style={{ marginLeft: 6 }} />
                      <span className="sr-only"> (не е видено)</span>
                    </>
                  ) : null}
                  {isLocked(item.feature) ? (
                    <>
                      <span aria-hidden="true" style={{ marginLeft: 4 }}>
                        🔒
                      </span>
                      {/* Visually hidden, not aria-hidden: the emoji marker above
                       * is decorative, so without this the link's accessible
                       * name would be just the label and a screen reader user
                       * would never learn the section is locked. */}
                      <span className="sr-only"> (заклучено)</span>
                    </>
                  ) : null}
                </Link>
              </Fragment>
            );
          })}
        </nav>
        <Link
          href={COUPLE_SUPPORT_HREF}
          className={`side-support${active?.href === COUPLE_SUPPORT_HREF ? " on" : ""}`}
          aria-current={active?.href === COUPLE_SUPPORT_HREF ? "page" : undefined}
        >
          <Icon name="life" />
          <span>
            <b>Поддршка</b>
            <span>Пријавете проблем или прашање →</span>
          </span>
        </Link>
        <Link href="/privacy" target="_blank" style={{ display: "block", padding: "12px 20px", fontSize: 12.5, color: "var(--side-text)" }}>
          Политика за приватност
        </Link>
      </aside>

      {drawerOpen && <div className="scrim" onClick={closeDrawer} aria-hidden />}

      <div className="main">
        <header className="top">
          <div className="title-wrap">
            <div>
              <p className="page-title couple-top-name">{heading.title}</p>
              <p className="page-sub">{heading.subtitle}</p>
            </div>
          </div>

          <div className="meta">
            <div className="meta-item meta-clock">
              <Icon name="cal" size="lg" style={{ color: "var(--ink-2)" }} />
              <div>
                <div className="meta-lab">Датум на настанот</div>
                <div className="meta-val">{formatMkDate(eventDate)}</div>
              </div>
            </div>
            <div className="meta-item">
              <LogoutButton />
            </div>
          </div>
        </header>

        {access && (access.phase === "memories" || access.cancelled || access.venueReadOnly) ? (
          <div className="shell-notices">
            {access.venueReadOnly ? <CoupleVenueReadOnlyBanner /> : null}
            <CoupleAccessBanner phase={access.phase} accessEnd={access.end} cancelled={access.cancelled} isWedding={access.isWedding} />
          </div>
        ) : null}
        <ReadOnlyProvider value={access?.phase === "memories" || Boolean(access?.venueReadOnly)}>
          {isLocked(page?.feature) ? <LockedContent audience="couple">{children}</LockedContent> : children}
        </ReadOnlyProvider>
      </div>

      <BottomTabBar
        items={tabs}
        moreOpen={drawerOpen}
        moreActive={!tabs.some((t) => t.active)}
        moreDot={moreDot}
        onMore={toggleDrawer}
        moreRef={buttonRef}
      />
    </div>
  );
}
