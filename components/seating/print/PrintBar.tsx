import { PrintButton } from "./PrintButton";
import "./print-bar.css";

/** The first row of every print page: back, what the sheet is for, the choices and the print button. Never printed. */
export function PrintBar({ title, text, backHref, children }: { title: string; text?: string; backHref?: string; children?: React.ReactNode }) {
  return (
    <div className="pb-bar">
      {backHref ? (
        <a href={backHref} className="btn btn-ghost">
          <span aria-hidden="true">←</span> Назад
        </a>
      ) : null}
      <div className="pb-text">
        <b>{title}</b>
        {text ? <span>{text}</span> : null}
      </div>
      {children}
      <PrintButton />
    </div>
  );
}
