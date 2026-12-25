"use client";

import { useId, useLayoutEffect, useRef } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { useEscapeClose } from "@/components/venue/dashboard/useEscapeClose";
import "./GuestWindow.css";

/**
 * For a form that opens in place of what the window shows (GuestWindow.css
 * hides the rest): it starts at its top and takes the focus, and closing it
 * gives the focus back to the button that opened it.
 */
export function useFormInPlace(open: boolean) {
  const formRef = useRef<HTMLFormElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const before = useRef(open);
  useLayoutEffect(() => {
    if (open === before.current) return;
    before.current = open;
    if (!open) {
      buttonRef.current?.focus();
      return;
    }
    const body = formRef.current?.closest(".gw-body");
    if (body) body.scrollTop = 0;
    formRef.current?.focus({ preventScroll: true });
  }, [open]);
  return { formRef, buttonRef };
}

/**
 * A window over the guest list: in the middle of the screen, on a phone a
 * sheet from the bottom. The title and the close button stay in view; what is
 * under them scrolls when it does not fit.
 */
export function GuestWindow({
  title,
  sub,
  note,
  size,
  onClose,
  children,
}: {
  title: string;
  /** One line under the title. */
  sub?: string;
  /** Stays in view with the title, for example what came of the last press. */
  note?: React.ReactNode;
  /** 440, 640 or 720px wide. */
  size: "s" | "m" | "l";
  onClose: () => void;
  children: React.ReactNode;
}) {
  const id = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeClose(onClose);

  // Before the next window's own focus: one window may open another in its place.
  useLayoutEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div className="modal-backdrop gw" onClick={onClose}>
      <div
        className={`modal-panel gw-panel gw-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        aria-describedby={sub ? `${id}-sub` : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gw-head">
          <div className="gw-title">
            <h2 id={id}>{title}</h2>
            {sub ? (
              <p id={`${id}-sub`} className="gw-sub">
                {sub}
              </p>
            ) : null}
            {note}
          </div>
          <button ref={closeRef} type="button" className="modal-close" onClick={onClose} aria-label="Затвори">
            <Icon name="x" size="sm" />
          </button>
        </div>
        <div className="gw-body">{children}</div>
      </div>
    </div>
  );
}
