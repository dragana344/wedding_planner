"use client";

import { usePathname } from "next/navigation";
import { STEP_COUNT, stepFromLocation, stepIntroText } from "@/lib/couple/step-flow";
import { useHash } from "./useHash";
import "./steps.css";

/**
 * The short instruction at the top of a step page ("Чекор N од 9" + the text).
 * Without `n` the step is read from the address, like StepBar: /couple/guests
 * hosts three of them.
 */
export function StepIntro({ n: fixedN }: { n?: number }) {
  const pathname = usePathname();
  const hash = useHash();
  const n = fixedN ?? stepFromLocation(pathname ?? "", hash);
  if (n === null) return null;
  const text = stepIntroText(n, fixedN === undefined ? hash : "");
  if (!text) return null;
  return (
    <section className="st-intro" aria-label={`Чекор ${n}`}>
      <p className="st-intro-k">
        ЧЕКОР {n} ОД {STEP_COUNT}
      </p>
      <p className="st-intro-t">{text}</p>
    </section>
  );
}
