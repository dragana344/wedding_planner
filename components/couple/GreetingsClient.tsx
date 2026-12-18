"use client";

import { useState } from "react";
import type { Greeting } from "@/lib/media/greetings";
import { formatDay } from "@/lib/media/format";
import { formatBytes } from "@/lib/media/limits";
import { partHref } from "@/lib/media/download-pin";
import "./GreetingsClient.css";

const INTRO =
  "Со клик на „Видео честитки“ ги гледате сите честитки од вашите гости. Секоја можете да ја преземете поединечно, или сите одеднаш како ZIP.";
const PRIVACY = "Честитките ги гледаат само организаторите. Салата не ги гледа во својот панел.";
const TEAM_QUOTE =
  "Најубавите моменти не се само оние што ги живееме, туку и оние што засекогаш ги чуваме во срцето. Вашите гости ќе ви подаруваат искрени зборови, насмевки, емоции и љубов, а ние ќе се погрижиме тие моменти да останат зачувани и достапни за повторно да ги доживувате.";

/** The ZIP of the visible video greetings: how many, how big, and the part links (lib/media/download-pin.ts). */
export type GreetingsZip = { count: number; bytes: number; parts: number; before: string };

function Intro() {
  return (
    <section className="gr-intro">
      <p className="gr-intro-text">{INTRO}</p>
      <p className="gr-intro-note">{PRIVACY}</p>
      <blockquote className="gr-quote">
        <p>„{TEAM_QUOTE}“</p>
        <footer>— Тимот на КАДЕ СИ?</footer>
      </blockquote>
    </section>
  );
}

/** The couple's greetings from guests (C2, C7), with hide and delete. */
export function GreetingsClient({ initialGreetings, zip }: { initialGreetings: Greeting[]; zip?: GreetingsZip }) {
  const [greetings, setGreetings] = useState(initialGreetings);
  const [error, setError] = useState<string | null>(null);

  async function setHidden(g: Greeting, hidden: boolean) {
    setError(null);
    const res = await fetch(`/api/couple/greetings/${g.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hidden }),
    });
    if (!res.ok) return setError("Не успеа промената. Обидете се повторно.");
    setGreetings((list) => list.map((x) => (x.id === g.id ? { ...x, hidden } : x)));
  }

  async function remove(g: Greeting) {
    if (!window.confirm("Да се избрише оваа честитка? Ова не може да се врати.")) return;
    setError(null);
    const res = await fetch(`/api/couple/greetings/${g.id}`, { method: "DELETE" });
    if (!res.ok) return setError("Не успеа бришењето. Обидете се повторно.");
    setGreetings((list) => list.filter((x) => x.id !== g.id));
  }

  if (greetings.length === 0) {
    return (
      <>
        <Intro />
        <p className="s4-empty">
          Сè уште нема честитки.
        </p>
      </>
    );
  }

  return (
    <>
      <Intro />
      {zip && zip.count > 0 && (
        <div className="gr-zip">
          {Array.from({ length: Math.max(1, zip.parts) }, (_, i) => (
            <a key={i} className="btn btn-gold" href={partHref("/api/couple/greetings/zip", i + 1, zip.before)}>
              {zip.parts > 1 ? `Преземи ги сите видео-честитки (ZIP, дел ${i + 1} од ${zip.parts})` : "Преземи ги сите видео-честитки (ZIP)"}
            </a>
          ))}
          <span className="gr-zip-hint">
            {zip.count} {zip.count === 1 ? "видео" : "видеа"}
            {zip.bytes > 0 ? ` · околу ${formatBytes(zip.bytes)}` : ""} · скриените честитки не се вклучени
          </span>
        </div>
      )}
      {error && (
        <p className="s4-error" role="alert">
          {error}
        </p>
      )}
      <ul className="s4-greetings">
        {greetings.map((g) => (
          <li key={g.id} className={`s4-greeting${g.hidden ? " is-hidden" : ""}`} data-testid={`greeting-${g.id}`}>
            <div className="s4-greeting-head">
              <strong>
                {g.firstName} {g.lastName}
              </strong>
              <span className="s4-greeting-date">{formatDay(g.createdAt)}</span>
              {g.hidden && <span className="badge">Скриена</span>}
              {!g.guestId && <span className="badge">Името не е потврдено</span>}
            </div>
            <p className="s4-greeting-text">{g.message}</p>
            {g.videoUrl && <video className="s4-greeting-video" src={g.videoUrl} controls preload="none" playsInline />}
            <div className="s4-photo-actions">
              {g.videoUrl && (
                // Same-origin route: a cross-origin Storage URL would ignore `download`.
                <a className="btn btn-ghost" href={`/api/couple/greetings/${g.id}/download`} download>
                  Преземи
                </a>
              )}
              <button className="btn btn-ghost" type="button" onClick={() => void setHidden(g, !g.hidden)}>
                {g.hidden ? "Прикажи" : "Скриј"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => void remove(g)}>
                Избриши
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
