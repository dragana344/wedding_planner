"use client";

import Link from "next/link";
import { useEffect } from "react";
import { reportClientError } from "@/lib/report-error";

/** What Next.js gives an error.tsx. `retry` loads the page again; its older `reset` only draws the same failure once more. */
export type PageErrorProps = { error: Error & { digest?: string }; retry: () => void };

/**
 * A page that failed inside a panel. The panel's error.tsx puts it in the
 * page's place: the layout around it stays, and with it the menu.
 */
export function PanelError({ error, retry, home }: PageErrorProps & { home: string }) {
  useEffect(() => {
    reportClientError(error);
  }, [error]);

  return (
    <div className="wrap">
      <section className="panel">
        <div className="empty" role="alert" style={{ padding: "72px 24px" }}>
          <b style={{ fontSize: "var(--fs-xl)" }}>Страницата не се вчита</b>
          <p style={{ maxWidth: 460, margin: "8px auto 20px", lineHeight: 1.6 }}>
            Обидете се повторно. Ако не помогне, другите страници од менито се отвораат како и досега.
          </p>
          <div className="do" style={{ flexWrap: "wrap" }}>
            <button type="button" className="btn btn-gold" onClick={retry}>
              Обиди се повторно
            </button>
            <Link href={home} className="btn btn-ghost">
              Почетна на панелот
            </Link>
          </div>
          {error.digest ? <p style={{ margin: "20px 0 0", fontSize: "var(--fs-sm)" }}>Референца: {error.digest}</p> : null}
        </div>
      </section>
    </div>
  );
}
