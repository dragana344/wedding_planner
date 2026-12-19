"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Modal } from "./Modal";
import { SpaceCard } from "./SpaceCard";
import { AddRoomForm } from "./AddRoomForm";
import { Icon } from "@/components/venue/shell/Icon";
import { listArchivedRooms, listRoomsWithSeatTotals, type Room, type RoomWithSeatTotal } from "@/lib/venue/rooms";
import { restoreRoomViaApi } from "@/lib/venue/rooms-client";
import { useManagerToken } from "@/components/venue/shell/ManagerElevationContext";
import { formatVenueDatePadded } from "@/lib/date";
import { errorMessage } from "@/lib/venue/user-error";
import { ManagerNote } from "@/components/venue/shell/ManagerNote";

/** Reads ?addRoom=1 (e.g. from the onboarding tour's CTA) and opens the add-
 * room modal once, then strips the param. Isolated behind Suspense per
 * Next.js's useSearchParams rule, same as OnboardingTour. */
function AutoOpenAddRoom({ onOpen }: { onOpen: () => void }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  useEffect(() => {
    if (searchParams.get("addRoom") === "1") {
      onOpen();
      router.replace("/venue/tables");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/**
 * Halls "deleted" while they had history (0190): they stay on past events
 * and reports; "Врати" (manager) offers them for new events and bookings
 * again. Hidden while there are none.
 */
function ArchivedRooms({ venueId, refreshKey, onRestored }: { venueId: string; refreshKey: unknown; onRestored: () => Promise<void> }) {
  const managerToken = useManagerToken();
  const [archived, setArchived] = useState<Room[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setArchived(await listArchivedRooms(venueId));
    } catch {
      // Only a convenience list: the halls themselves are unaffected.
    }
  }, [venueId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function restore(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await restoreRoomViaApi(id, managerToken);
      await onRestored();
      await load();
    } catch (err) {
      setError(errorMessage(err, "Не успеа враќањето на просторијата."));
    } finally {
      setBusyId(null);
    }
  }

  if (archived.length === 0) return null;
  return (
    <section className="panel">
      <div className="panel-h">
        <h2 className="panel-t">Архивирани простории</h2>
      </div>
      <div style={{ padding: "0 16px 16px" }}>
        <p className="ev-hint" style={{ margin: "0 0 8px" }}>
          Остануваат на минатите настани и резервации, но не се нудат за нови.
        </p>
        <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {archived.map((r) => (
            <li key={r.id} style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0" }}>
              <span style={{ flex: 1 }}>
                {r.name} <span className="ev-hint">· архивирана {r.archived_at ? formatVenueDatePadded(r.archived_at) : ""}</span>
              </span>
              {managerToken ? (
                <button type="button" className="btn btn-ghost" disabled={busyId !== null} onClick={() => void restore(r.id)}>
                  Врати
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    </section>
  );
}

export function TablesClient({
  venueId,
  initialRooms,
}: {
  venueId: string;
  initialRooms: RoomWithSeatTotal[];
}) {
  const [rooms, setRooms] = useState(initialRooms);
  const [showAdd, setShowAdd] = useState(false);
  // 0190: halls are added and changed by a manager only; staff see them.
  const venueReadOnly = useReadOnly();
  const canEdit = useManagerToken() !== null && !venueReadOnly;

  async function refresh() {
    setRooms(await listRoomsWithSeatTotals(venueId));
    setShowAdd(false);
  }

  const totalSeats = rooms.reduce((sum, r) => sum + r.seatTotal, 0);

  return (
    <div className="wrap">
      {canEdit ? (
        <>
          <Suspense fallback={null}>
            <AutoOpenAddRoom onOpen={() => setShowAdd(true)} />
          </Suspense>
          <div className="actions">
            <button className="btn btn-gold" type="button" onClick={() => setShowAdd(true)}>
              <Icon name="plus" />
              ДОДАДИ ПРОСТОРИЈА
            </button>
          </div>
        </>
      ) : (
        <ManagerNote className="ev-hint">Простории, маси и планови менува само менаџер.</ManagerNote>
      )}

      <section className="tiles tiles-compact" aria-label="Преглед" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
        <div className="tile">
          <span className="badge"><Icon name="pin" size="lg" /></span>
          <div>
            <div className="num">{rooms.length}</div>
            <div className="lab">Простории<span>сали и тераси</span></div>
          </div>
        </div>
        <div className="tile">
          <span className="badge"><Icon name="seats" size="lg" /></span>
          <div>
            <div className="num">{totalSeats}</div>
            <div className="lab">Вкупно места<span>во сите простории</span></div>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-h">
          <h2 className="panel-t">Простории и инвентар на маси</h2>
        </div>
        {rooms.length === 0 ? (
          <div className="empty">
            <b>Нема простории</b>
            Додадете просторија за да почнете со планирање на распоредот на масите.
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
              gap: 14,
              padding: 16,
            }}
          >
            {rooms.map((room) => (
              <SpaceCard key={room.id} room={room} />
            ))}
          </div>
        )}
      </section>

      <ArchivedRooms venueId={venueId} refreshKey={rooms} onRestored={refresh} />

      {showAdd && canEdit ? (
        <Modal title="Нова просторија" onClose={() => setShowAdd(false)}>
          <AddRoomForm venueId={venueId} onSaved={refresh} />
        </Modal>
      ) : null}
    </div>
  );
}
