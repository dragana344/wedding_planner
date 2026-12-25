"use client";

import { Icon } from "@/components/venue/shell/Icon";
import { useEscapeClose } from "./useEscapeClose";

export function Modal({
  title,
  onClose,
  children,
  hideHeader = false,
  wide = false,
  small = false,
  className = "",
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** When the child content renders its own header (name + actions), skip
   * this component's default title/close row instead of showing both. */
  hideHeader?: boolean;
  /** Widens the panel for two-column content (e.g. the package editor). */
  wide?: boolean;
  /** One or two fields: a small window instead of the width of a form. */
  small?: boolean;
  /** Extra classes on the panel (e.g. a taller canvas layout). */
  className?: string;
}) {
  useEscapeClose(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal-panel${wide ? " wide" : ""}${small ? " small" : ""}${className ? ` ${className}` : ""}`} onClick={(e) => e.stopPropagation()}>
        {hideHeader ? null : (
          <div className="modal-head">
            <h2>{title}</h2>
            <button onClick={onClose} aria-label="Затвори" className="modal-close">
              <Icon name="x" size="sm" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
