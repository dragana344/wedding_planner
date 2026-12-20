"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { IconSprite } from "./IconSprite";
import { Icon } from "./Icon";
import { matchNavItem } from "./nav";
import { VenueNav } from "./VenueNav";
import { OnboardingTour } from "./OnboardingTour";
import { LockedContent } from "@/components/entitlements/LockedBanner";
import type { FeatureKey } from "@/lib/entitlements/features";
import { useDrawer } from "./useDrawer";
import { TopAlert, TopMenuButton } from "@/components/shared/PanelTop";
import { BrandMark } from "@/components/venue/shell/BrandMark";
import type { BrandVars } from "@/lib/venue/brand-palette";
import { TABLE_RESERVATIONS_ENABLED } from "@/lib/venue/demo-scope";
import { AccountMenu } from "./AccountMenu";
import { ManagerElevationProvider } from "./ManagerElevationContext";
import { ManagerLoginModal } from "./ManagerNote";
import { PasswordResetNotice } from "./PasswordResetNotice";
import { VenueDeletionBanner } from "./VenueDeletionBanner";
import { TermsUpdateBanner, VENUE_TERMS_HREF } from "./TermsUpdateBanner";
import { VenueRestrictionBanner } from "./VenueRestrictionBanner";
import { ReadOnlyProvider } from "@/components/shared/ReadOnlyContext";

const MK_MONTHS = [
  "Јануари", "Февруари", "Март", "Април", "Мај", "Јуни",
  "Јули", "Август", "Септември", "Октомври", "Ноември", "Декември",
];
const MK_DAYS = ["Недела", "Понеделник", "Вторник", "Среда", "Четврток", "Петок", "Сабота"];


const ALERTS_HREF = "/venue/notifications";

/**
 * Live clock for the top bar. Rendered only after mount — the server and client
 * would otherwise disagree on the current minute and trip a hydration warning.
 */
function useNow() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function PanelShell({
  venueName,
  lockedFeatures = [],
  badges,
  dots,
  brand,
  deletionScheduledFor,
  termsUpdatePending,
  restriction,
  children,
}: {
  /**
   * Group E decision 4: the admin's warning or read-only level and its
   * reason. Shows VenueRestrictionBanner; read-only also hides the add forms
   * (the API refuses the changes either way).
   */
  restriction?: { level: "none" | "warning" | "read_only"; reason: string | null };
  /** A newer Terms version than the venue accepted: a banner for the owner, never blocking. */
  termsUpdatePending?: boolean;
  /** 0172: when the admin-scheduled deletion of this venue runs; shows VenueDeletionBanner. */
  deletionScheduledFor?: string | null;
  /** The venue's own logo and accent colour (0087), when its plan includes branding. */
  brand?: { logoUrl: string | null; vars: BrandVars | null };
  venueName: string;
  /** Feature keys the venue's plan does not include (admin dashboard spec
   * §4.4). Locks the matching nav items and shows LockedBanner on their
   * pages. Defaults to none locked, so existing callers keep working. */
  lockedFeatures?: FeatureKey[];
  /** Count badges on nav items, keyed by href. */
  badges?: Partial<Record<string, number>>;
  /** Plain unseen-dot (no count) on nav items, keyed by href. */
  dots?: Partial<Record<string, boolean>>;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [mini, setMini] = useState(false);
  const { open: drawerOpen, toggle: toggleDrawer, close: closeDrawer, drawerRef, buttonRef } = useDrawer();
  const now = useNow();
  const active = matchNavItem(pathname);
  const isLocked = (feature?: FeatureKey) => Boolean(feature && lockedFeatures.includes(feature));
  const moreDot = [...Object.entries(badges ?? {}), ...Object.entries(dots ?? {})].some(([href, v]) => href !== ALERTS_HREF && Boolean(v));
  const newHref = TABLE_RESERVATIONS_ENABLED ? "/venue/reservations" : "/venue/events/new";
  const newLabel = TABLE_RESERVATIONS_ENABLED ? "Нова резервација" : "Нов настан";

  return (
    <div className={`vp vp-venue app${mini ? " mini" : ""}`} style={(brand?.vars ?? undefined) as React.CSSProperties | undefined}>
      <IconSprite />

      <ManagerElevationProvider venueName={venueName}>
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
            <div className="brand-name">{venueName}</div>
            <div className="brand-sub">Панел за управување</div>
          </div>
        </div>

        <VenueNav activeHref={active.href} isLocked={isLocked} badges={badges} dots={dots} />

        {restriction?.level === "read_only" ? null : (
          <Link className="quick" href={newHref}>
            <b>
              <Icon name="bolt" />
              <span>{newLabel}</span>
            </b>
            <span>
              {TABLE_RESERVATIONS_ENABLED ? "Резервирај маса / термин" : "Свадба, роденден, прослава"}
              <Icon name="right" size="sm" />
            </span>
          </Link>
        )}

        <div className="devs">
          <b>Онлајн пристап</b>
          <p>
            Управувајте со вашиот локал од каде било и во било кое време. Сите податоци се
            синхронизираат во реално време.
          </p>
          <div className="ic-row">
            <div>
              <Icon name="laptop" size="lg" />
              Компјутер
            </div>
            <div>
              <Icon name="tablet" size="lg" />
              Таблет
            </div>
            <div>
              <Icon name="mobile" size="lg" />
              Телефон
            </div>
          </div>
        </div>
      </aside>

      {drawerOpen && <div className="scrim" onClick={closeDrawer} aria-hidden />}

      <div className="main">
        <header className="top">
          <div className="top-lead">
            <TopMenuButton open={drawerOpen} dot={moreDot} onClick={toggleDrawer} buttonRef={buttonRef} />
            <div className="title-wrap">
              <div>
                <h1 className="page-title">{active.title}</h1>
                <p className="page-sub">{active.subtitle}</p>
              </div>
            </div>
          </div>
          {restriction?.level === "read_only" || pathname === newHref ? null : (
            <Link className="top-new" href={newHref}>
              {newLabel}
            </Link>
          )}
          <TopAlert href={ALERTS_HREF} icon="bell" label="Известувања" count={badges?.[ALERTS_HREF]} dot={dots?.[ALERTS_HREF]} />

          <div className="meta">
            <div className="meta-item meta-clock">
              <Icon name="cal" size="lg" style={{ color: "var(--ink-2)" }} />
              <div>
                <div className="meta-lab">Денес е</div>
                <div className="meta-val">
                  {now
                    ? `${String(now.getDate()).padStart(2, "0")} ${MK_MONTHS[now.getMonth()]} ${now.getFullYear()}`
                    : "-"}
                </div>
                <div className="meta-lab">{now ? MK_DAYS[now.getDay()] : ""}</div>
              </div>
            </div>
            <div className="meta-item meta-clock">
              <Icon name="clock" size="lg" style={{ color: "var(--ink-2)" }} />
              <div className="meta-val">
                {now
                  ? `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
                  : "-"}
              </div>
            </div>
            <div className="meta-item">
              <AccountMenu venueName={venueName} />
            </div>
          </div>
        </header>

        <VenueRestrictionBanner level={restriction?.level} reason={restriction?.reason} />
        <VenueDeletionBanner scheduledFor={deletionScheduledFor} />
        <TermsUpdateBanner pending={termsUpdatePending} onTermsPage={pathname === VENUE_TERMS_HREF} />
        <PasswordResetNotice />
        <ReadOnlyProvider value={restriction?.level === "read_only"}>
          {isLocked(active.feature) ? <LockedContent audience="venue">{children}</LockedContent> : children}
        </ReadOnlyProvider>
      </div>

      <Suspense fallback={null}>
        <OnboardingTour />
      </Suspense>
      <ManagerLoginModal />
      </ManagerElevationProvider>
    </div>
  );
}
