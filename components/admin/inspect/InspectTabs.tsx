import Link from "next/link";
import { INSPECT_SECTIONS, INSPECT_SECTION_LABEL, type InspectSection } from "@/lib/admin/inspect";

// The inspect view's sections, as plain links (each one is its own server
// render, and its own audit row — never prefetched, so a row means a view).
export function InspectTabs({ venueId, active }: { venueId: string; active: InspectSection }) {
  return (
    <nav className="bar" aria-label="Делови">
      <div className="seg" style={{ flexWrap: "wrap" }}>
        {INSPECT_SECTIONS.map((s) => (
          <Link
            key={s}
            href={s === "overview" ? `/admin/venues/${venueId}/inspect` : `/admin/venues/${venueId}/inspect?tab=${s}`}
            aria-current={s === active ? "page" : undefined}
            prefetch={false}
          >
            {INSPECT_SECTION_LABEL[s]}
          </Link>
        ))}
      </div>
    </nav>
  );
}
