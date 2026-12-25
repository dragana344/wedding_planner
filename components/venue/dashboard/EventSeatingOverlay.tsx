"use client";

import { useEffect, useState } from "react";
import { useFeatureLocked } from "@/components/shared/LockedFeaturesContext";
import { Icon } from "@/components/venue/shell/Icon";
import { VenueEventSeating } from "./VenueEventSeating";
import { listFixedElements, listEventLayoutElements, type FixedElement, type EventLayoutElement } from "@/lib/venue/floorplan";
import { listTableTypes, type Room, type TableType } from "@/lib/venue/rooms";
import { getRoomSeatingForStaff } from "@/lib/seating/read";
import { resolveSupabaseClient } from "@/lib/supabase/resolve-client";
import type { RoomSeating } from "@/lib/seating/types";
import { errorMessage } from "@/lib/venue/user-error";
import { getVenueLogoUrl } from "@/lib/venue/venue-profile";

/**
 * Full-size overlay for editing one room's seating for an event, opened from
 * the event modal instead of navigating to /venue/events/[id]/seating/[room].
 * Stacks above the (smaller) event-edit modal so staff can return to it after
 * closing this, and gives the floor plan the space it actually needs — the
 * event modal is capped at 640px, nowhere near enough to work a real room
 * layout at scale. Staff without a manager login (and anyone, for a past
 * event) get it look-only — see VenueEventSeating.
 */
export function EventSeatingOverlay({
  eventId,
  eventName,
  room,
  venueId,
  pastEvent = false,
  guestCountEstimate = null,
  onClose,
}: {
  eventId: string;
  eventName: string;
  room: Room;
  venueId: string;
  pastEvent?: boolean;
  guestCountEstimate?: number | null;
  onClose: () => void;
}) {
  const [data, setData] = useState<{
    fixedElements: FixedElement[];
    layoutElements: EventLayoutElement[];
    tableTypes: TableType[];
    seating: RoomSeating;
    logoUrl: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const qrLocked = useFeatureLocked("print_qr");

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listFixedElements(room.id),
      listEventLayoutElements(eventId, room.id),
      listTableTypes(room.id),
      getRoomSeatingForStaff(resolveSupabaseClient(), eventId, room.id),
      getVenueLogoUrl(venueId),
    ])
      .then(([fixedElements, layoutElements, tableTypes, seating, logoUrl]) => {
        if (!cancelled) setData({ fixedElements, layoutElements, tableTypes, seating, logoUrl });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err, "Не успеа вчитувањето на распоредот на седење."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, room.id, venueId]);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose]);

  return (
    <div className="seating-overlay-backdrop" onClick={onClose}>
      <div className="seating-overlay-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>
            {room.name} - {eventName}
          </h2>
          <button onClick={onClose} aria-label="Затвори" className="modal-close">
            <Icon name="x" size="sm" />
          </button>
        </div>
        <div className="seating-overlay-body">
          {error ? (
            <p style={{ color: "var(--bad)", padding: 20 }}>{error}</p>
          ) : !data ? (
            <p className="ev-hint" style={{ padding: 20 }}>
              Се вчитува распоредот...
            </p>
          ) : (
            <VenueEventSeating
              eventId={eventId}
              eventName={eventName}
              room={room}
              initialFixedElements={data.fixedElements}
              initialLayoutElements={data.layoutElements}
              initialTableTypes={data.tableTypes}
              initialSeating={data.seating}
              pastEvent={pastEvent}
              guestCountEstimate={guestCountEstimate}
              logoUrl={data.logoUrl}
              printLinks={{ plan: `/venue/events/${eventId}/print/plan`, qr: qrLocked ? undefined : `/venue/events/${eventId}/print/qr` }}
              inWindow
            />
          )}
        </div>
      </div>
    </div>
  );
}
