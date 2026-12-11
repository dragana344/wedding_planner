"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { nextBlockedReason, nextHref, prevStep, stepFromLocation, STEP_COUNT, type StepFlowItem } from "@/lib/couple/step-flow";
import "./steps.css";

/**
 * Bottom of a step page: "ВРАТИ НАЗАД" (left), "Чекор N од 9" with dots,
 * "ПОНАТАМУ" (right). Steps that are locked or not for this event are
 * skipped. ПОНАТАМУ never blocks, except on step 1 while the agenda is empty
 * (`agendaCount` is passed only there).
 */
export function StepBar({ n: fixedN, flow, agendaCount }: { n?: number; flow: StepFlowItem[]; agendaCount?: number }) {
  // Without `n` the step is read from the address: /couple/guests hosts steps 3, 4, 5 and 6, told apart by the #hash.
  const pathname = usePathname();
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    // A <Link> to #hash on the same page uses history.pushState, which fires no hashchange: re-read after any click.
    const onClick = () => window.setTimeout(read, 0);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", read);
      document.removeEventListener("click", onClick);
    };
  }, [pathname]);
  const readOnly = useReadOnly();
  const n = fixedN ?? stepFromLocation(pathname ?? "", hash);
  if (n === null) return null;
  const prev = prevStep(flow, n);
  const next = nextHref(flow, n);
  // A read-only panel cannot add agenda items, so ПОНАТАМУ must not wait for one.
  const blocked = agendaCount === undefined || readOnly ? null : nextBlockedReason(n, agendaCount);
  return (
    <nav className="st-bar" aria-label="Чекори за организација">
      <div className="st-bar-mid">
        <span className="st-bar-count">
          Чекор {n} од {STEP_COUNT}
        </span>
        <ol className="st-dots" aria-hidden="true">
          {flow.map((s) => (
            <li key={s.n} className={`st-dot${s.n === n ? " is-now" : s.n < n ? " is-past" : ""}${s.skipped ? " is-skipped" : ""}`} />
          ))}
        </ol>
      </div>
      <div className="st-bar-btns">
        {prev ? (
          <Link href={prev.href} className="st-btn st-btn-back">
            <span aria-hidden="true">←</span> ВРАТИ НАЗАД
          </Link>
        ) : (
          <Link href="/couple" className="st-btn st-btn-back">
            <span aria-hidden="true">←</span> ПОЧЕТНА
          </Link>
        )}
        {blocked ? (
          <button type="button" className="st-btn st-btn-next" disabled aria-disabled="true" aria-describedby="st-blocked">
            ПОНАТАМУ <span aria-hidden="true">→</span>
          </button>
        ) : (
          <Link href={next} className="st-btn st-btn-next">
            ПОНАТАМУ <span aria-hidden="true">→</span>
          </Link>
        )}
      </div>
      {blocked ? (
        <p id="st-blocked" className="st-blocked" role="status">
          {blocked}
        </p>
      ) : null}
    </nav>
  );
}
