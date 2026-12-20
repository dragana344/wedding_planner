import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";
import type { SetupProgress } from "@/lib/couple/setup-steps";
import "./SetupGuide.css";

/**
 * "Чекор по чекор": the couple's setup in the suggested order. The first
 * unfinished step starts open with what to do and a button to the right
 * page; every other step folds to one line and opens on click, done or not.
 * Nothing is ticked by hand: each step reads the event's own data.
 */
export function SetupGuide({ progress }: { progress: SetupProgress }) {
  const { steps, doneCount, currentIndex } = progress;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 100;

  return (
    <div className="sg">
      <section className="first-box sg-head">
        <div>
          <h2 className="sg-title">{currentIndex === null ? "Сè е подготвено!" : `Следно: ${steps[currentIndex].title}`}</h2>
          <p className="sg-lead">
            {currentIndex === null
              ? "Ги поминавте сите чекори. Од тука натаму само следете ги одговорите на гостите."
              : "Чекорот се штиклира сам кога ќе го завршите."}
          </p>
        </div>
        <div className="sg-meter" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label="Завршени чекори">
          <div className="sg-meter-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          <span>
            {doneCount} / {steps.length} готови
          </span>
        </div>
      </section>

      <ol className="sg-steps">
        {steps.map((step, index) => {
          const current = index === currentIndex;
          const state = current ? "current" : step.done ? "done" : "open";
          return (
            <li key={step.key}>
              {/* Every step can be opened at any time; the suggested one starts open. */}
              <details className={`panel sg-step sg-${state}`} open={current} aria-current={current ? "step" : undefined}>
                <summary className="sg-step-h">
                  <span className="sg-num" aria-hidden="true">
                    {step.done ? <Icon name="tick" size="sm" /> : index + 1}
                  </span>
                  <span className="sg-step-t">
                    <b>{step.title}</b>
                    <span>{step.status}</span>
                  </span>
                  {current ? <span className="sg-tag">Следно</span> : null}
                  <Icon name="down" size="sm" className="sg-chev" />
                </summary>
                <div className="sg-body">
                  <p className="sg-why">{step.why}</p>
                  <ol className="sg-how">
                    {step.how.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ol>
                  <div className="sg-actions">
                    <Link className={step.done ? "btn btn-ghost" : "btn btn-gold"} href={step.href}>
                      {step.cta} <Icon name="right" size="sm" />
                    </Link>
                    {step.done ? null : <span className="sg-hint">Кога ќе завршите, вратете се тука: чекорот ќе се штиклира сам.</span>}
                  </div>
                </div>
              </details>
            </li>
          );
        })}
      </ol>

      {currentIndex === null ? (
        <section className="panel sg-finish">
          <b>Што понатаму</b>
          <ul>
            <li>Во „Гости“ следете кој потврдил. Одговорите стигнуваат сами.</li>
            <li>Пред денот, во „Албум“ испечатете ги QR картичките за масите, за гостите да ги споделат фотографиите.</li>
            <li>Ако нешто се смени, само сменете го. Поканата и распоредот секогаш ја покажуваат последната верзија.</li>
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** The one card on Почетна: what to do next, with a button straight to it. */
export function NextStepCard({ progress }: { progress: SetupProgress }) {
  const { steps, doneCount, currentIndex } = progress;
  if (currentIndex === null) return null;
  const step = steps[currentIndex];
  return (
    <section className="panel sg-next">
      <div className="sg-next-text">
        <p className="sg-kicker">
          Следен чекор · {currentIndex + 1} од {steps.length}
        </p>
        <b>{step.title}</b>
        <span>{step.why}</span>
      </div>
      <div className="sg-next-actions">
        <Link className="btn btn-gold" href={step.href}>
          {step.cta} <Icon name="right" size="sm" />
        </Link>
        <Link className="sg-again" href="/couple/setup">
          Сите чекори ({doneCount}/{steps.length})
        </Link>
      </div>
    </section>
  );
}
