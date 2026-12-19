import { SprigIcon } from "@/components/seating/couple-icons";

/**
 * The one header of a couple page: the gold sprig, the page's h1 and a
 * subtitle. The couple's names are in the bar above (CoupleShell), so they are
 * not repeated here. Pages wrap their content in `<div className="cs-page">`
 * (the ivory/gold look from components/seating/couple-seating.css) and put
 * this first. `aside` is for a button or two at the right of the title;
 * `children` go under the subtitle.
 */
export function CoupleHeader({
  title,
  subtitle,
  aside,
  children,
}: {
  title: string;
  subtitle?: string;
  aside?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="cs-head">
      <SprigIcon className="cs-head-sprig" />
      <div className="cs-head-text">
        <h1 className="cs-title">{title}</h1>
        {subtitle ? <p className="cs-sub">{subtitle}</p> : null}
        {children}
      </div>
      {aside ? <div className="cs-head-aside">{aside}</div> : null}
    </header>
  );
}
