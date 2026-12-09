import Link from "next/link";
import { Icon } from "@/components/venue/shell/Icon";

// The venue page's way into "Погледни како локалот" (read-only).
export function InspectLink({ venueId }: { venueId: string }) {
  return (
    <p style={{ margin: 0 }}>
      <Link href={`/admin/venues/${venueId}/inspect`} className="btn btn-ghost" prefetch={false}>
        <Icon name="eye" size="sm" /> Погледни како локалот (само за читање)
      </Link>
    </p>
  );
}
