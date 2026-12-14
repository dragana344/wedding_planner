import { STEP_COUNT, STEP_INTROS } from "@/lib/couple/step-flow";
import "./steps.css";

/** The short instruction at the top of a step page ("Чекор N од 9" + the text). */
export function StepIntro({ n }: { n: number }) {
  const text = STEP_INTROS[n];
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
