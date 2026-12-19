"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import { Modal } from "@/components/venue/dashboard/Modal";

/**
 * A ▾ arrow that opens a scrollable popup with a from/to date-range picker.
 * Used next to a panel title (admin overview, venue notifications) — render
 * it directly beside the <h2>, not at the far end of a space-between row,
 * so the arrow reads as "more options for this title" rather than an
 * unrelated action floating on the other side of the panel.
 *
 * Picking a range is a client-side navigation to the same page with the range
 * in its address, next to whatever was already there (colour, person, another
 * panel's range); the server reads it from searchParams as before. `isOpen`
 * comes from the server already knowing whether a range is active, so opening
 * that address later shows this popup pre-filled with its result.
 */
export function RangePanel({
  title,
  fromName,
  toName,
  defaultFrom,
  defaultTo,
  isOpen,
  resetHref,
  resetLabel,
  triggerLabel,
  children,
}: {
  title: string;
  fromName: string;
  toName: string;
  defaultFrom?: string;
  defaultTo?: string;
  isOpen: boolean;
  resetHref: string;
  resetLabel: string;
  /** Shows a labelled calendar button instead of the bare ▾ arrow. */
  triggerLabel?: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(isOpen);
  const router = useRouter();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const range = new FormData(e.currentTarget);
    const params = new URLSearchParams(window.location.search);
    for (const name of [fromName, toName]) {
      const value = String(range.get(name) ?? "");
      if (value) params.set(name, value);
      else params.delete(name);
    }
    router.push(`${window.location.pathname}?${params}`);
  }

  return (
    <>
      {triggerLabel ? (
        <button type="button" className="btn btn-ghost" aria-label={`Избери период за: ${title}`} onClick={() => setOpen(true)}>
          <Icon name="cal" size="sm" />
          {triggerLabel}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-ghost"
          style={{ padding: "4px 8px" }}
          aria-label={`Избери период за: ${title}`}
          onClick={() => setOpen(true)}
        >
          <Icon name="down" size="sm" />
        </button>
      )}
      {open ? (
        <Modal title={title} onClose={() => setOpen(false)}>
          <form className="bar" aria-label={`Период за ${title}`} onSubmit={handleSubmit}>
            <div>
              <label className="lab-s" htmlFor={`${fromName}-input`}>
                Од датум
              </label>
              <input id={`${fromName}-input`} type="date" className="fld" name={fromName} defaultValue={defaultFrom} required />
            </div>
            <div>
              <label className="lab-s" htmlFor={`${toName}-input`}>
                До датум
              </label>
              <input id={`${toName}-input`} type="date" className="fld" name={toName} defaultValue={defaultTo} />
            </div>
            <button className="btn btn-gold" type="submit">
              Прикажи
            </button>
            {isOpen ? (
              <Link className="btn btn-ghost" href={resetHref}>
                {resetLabel}
              </Link>
            ) : null}
          </form>
          <div style={{ maxHeight: "55vh", overflowY: "auto", marginTop: 16 }}>{children}</div>
        </Modal>
      ) : null}
    </>
  );
}
