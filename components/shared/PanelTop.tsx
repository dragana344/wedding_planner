import type { CSSProperties, ReactNode, Ref } from "react";
import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";

/*
 * The parts of a panel's top bar that stand only on phones and upright
 * tablets (up to 900px, app/panel-top.css), shared by the venue, couple and
 * admin shells. Wider screens have the sidebar and show none of this.
 */

/** Opens the menu (#panel-nav). On a phone the whole title is the button. */
export function TopMenuButton({
  open,
  dot,
  onClick,
  buttonRef,
}: {
  open: boolean;
  /** Something new waits in a section that is only in the menu. */
  dot?: boolean;
  onClick: () => void;
  buttonRef: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={buttonRef} type="button" className="top-menu" aria-controls="panel-nav" aria-expanded={open} onClick={onClick}>
      <span className="top-menu-ic">
        <Icon name={open ? "x" : "burger"} />
        {dot && !open ? <span className="top-dot" aria-hidden="true" /> : null}
      </span>
      <span className="top-menu-lab">Мени</span>
      {dot ? <span className="sr-only"> (има ново)</span> : null}
    </button>
  );
}

/** The section people look at between other work (notifications, messages), one tap away. */
export function TopAlert({ href, icon, label, count = 0, dot }: { href: string; icon: string; label: string; count?: number; dot?: boolean }) {
  return (
    <Link href={href} className="top-alert" aria-label={count > 0 ? `${label}, ${count} нови` : dot ? `${label}, има ново` : label}>
      <Icon name={icon} />
      {count > 0 ? <span className="top-count">{count > 99 ? "99+" : count}</span> : dot ? <span className="top-dot" /> : null}
    </Link>
  );
}

/** A named group of links in the menu. The sidebar shows the same links as one list. */
export function NavGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="nav-g">
      <div className="nav-gt">{label}</div>
      {children}
    </div>
  );
}

/** Splits a panel's links into its menu groups. `order` keeps the sidebar's own order (app/panel-top.css). */
export function groupNav<T extends { href: string }>(items: T[], groups: { label: string; hrefs: string[] }[]): { label: string; items: (T & { style: CSSProperties })[] }[] {
  const placed = items.map((item, index) => ({ ...item, style: { order: index } }));
  const named = groups.map(({ label, hrefs }) => ({ label, items: placed.filter((i) => hrefs.includes(i.href)) }));
  // A link nobody put in a group still shows, with the last one.
  named[named.length - 1].items.push(...placed.filter((i) => !groups.some((g) => g.hrefs.includes(i.href))));
  return named.filter((g) => g.items.length > 0);
}
