import { SprigIcon } from "@/components/seating/couple-icons";

/**
 * The couple panel's page header, as on Буџет / Чеклиста / Белешки: the gold
 * sprig, the couple's names as a small gold line, a serif title and a
 * subtitle. Pages wrap their content in `<div className="cs-page">` (the
 * ivory/gold look from components/seating/couple-seating.css) and put this
 * first. `aside` is for a button or two at the right of the title.
 */
export function CoupleHeader({
  coupleNames,
  title,
  subtitle,
  aside,
}: {
  coupleNames: string;
  title: string;
  subtitle?: string;
  aside?: React.ReactNode;
}) {
  return (
    <header className="cs-head">
      <SprigIcon className="cs-head-sprig" />
      <div className="cs-head-text">
        <p className="cs-eyebrow">{coupleNames}</p>
        <h2 className="cs-title">{title}</h2>
        {subtitle ? <p className="cs-sub">{subtitle}</p> : null}
      </div>
      {aside ? <div className="cs-head-aside">{aside}</div> : null}
    </header>
  );
}
