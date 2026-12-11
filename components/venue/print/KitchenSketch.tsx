import { PrintRoomSvg } from "@/components/seating/print/PrintPlan";
import type { PrintRoom } from "@/lib/seating/print";

export const KITCHEN_SKETCH_HINT = "Бројот на секоја маса е ист како во листата подолу („Маса 4“).";

/**
 * "Скица на салата": every hall drawn compactly with each table by its
 * number, so the kitchen and the waiters can find "Маса 4". Layout only — it
 * has no seats and no guest names to show.
 */
export function KitchenSketch({ rooms }: { rooms: PrintRoom[] }) {
  if (rooms.length === 0) return null;
  return (
    <div className="kitchen-section kitchen-sketch">
      <h2>Скица на салата</h2>
      <p className="kitchen-estimate">{KITCHEN_SKETCH_HINT}</p>
      {rooms.map((room) => (
        <figure key={room.id} className="kitchen-sketch-room" aria-label={`Скица на сала ${room.name}`}>
          <PrintRoomSvg room={room} testId="kitchen-sketch-svg" className="kitchen-sketch-svg" />
          {rooms.length > 1 ? <figcaption>{room.name}</figcaption> : null}
        </figure>
      ))}
    </div>
  );
}
