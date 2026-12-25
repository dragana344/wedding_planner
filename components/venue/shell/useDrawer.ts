"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The height of the faded edge of the side menu's list (app/side-menu.css). */
const FADE = 28;

/**
 * Mobile navigation drawer (D1) shared by the venue and couple shells. Under
 * 900px the sidebar is off-canvas; this owns its open state, Escape, the focus
 * trap, the page scroll lock and closing on navigation. Above 900px the CSS
 * ignores `open`, so the state is harmless there; what matters there is that
 * the open page's link is in view when the list is longer than the window.
 */
export function useDrawer() {
  const [open, setOpen] = useState(false);
  const drawerRef = useRef<HTMLElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const pathname = usePathname();

  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((v) => !v), []);

  // Close whenever the route changes (a nav link was followed).
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    const list = drawerRef.current?.querySelector(".nav");
    const link = list?.querySelector('[aria-current="page"]');
    if (!list || !link || list.scrollHeight <= list.clientHeight) return;
    const box = list.getBoundingClientRect();
    const at = link.getBoundingClientRect();
    if (at.top < box.top + FADE) list.scrollTop += at.top - box.top - FADE;
    else if (at.bottom > box.bottom - FADE) list.scrollTop += at.bottom - box.bottom + FADE;
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const items = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !drawerRef.current.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !drawerRef.current.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      button?.focus();
    };
  }, [open]);

  return { open, toggle, close, drawerRef, buttonRef };
}
