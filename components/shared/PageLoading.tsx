import "./page-loading.css";

/**
 * What every panel shows from the click until the page's data arrives. With a
 * loading.tsx next to the layout Next.js switches the page (and so the menu
 * and the title) at once instead of waiting for the server. It covers only
 * moves between the folder's direct children, so a section with pages of its
 * own inside (a list and its details) has a loading.tsx too.
 */
export function PageLoading() {
  return (
    <div className="pl" role="status">
      <span className="sr-only">Се вчитува…</span>
      <div className="pl-tiles" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="pl-box">
            <div className="pl-bar" />
            <div className="pl-bar pl-short" />
          </div>
        ))}
      </div>
      <div className="pl-box" aria-hidden="true">
        <div className="pl-bar pl-short" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="pl-bar" />
        ))}
      </div>
    </div>
  );
}
