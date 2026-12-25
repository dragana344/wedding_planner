"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import { roomUsage, type Room } from "@/lib/venue/rooms";
import { deleteRoomViaApi, restoreRoomViaApi, updateRoomViaApi } from "@/lib/venue/rooms-client";
import { errorMessage } from "@/lib/venue/user-error";
import { todayIn, VENUE_TIME_ZONE } from "@/lib/date";
import { ManagerNote } from "@/components/venue/shell/ManagerNote";
import { useReadOnly } from "@/components/shared/ReadOnlyContext";

/**
 * The room itself: rename (name, address, map link), delete/archive with its
 * confirmation, and restore of an archived room. Two pieces of markup: the
 * edit/delete buttons for the page header, and the notes and forms for the
 * panel body.
 */
export function useRoomIdentity({
  room,
  managerToken,
  isManager,
  isArchived,
  canEdit,
}: {
  room: Room;
  managerToken: string | null;
  isManager: boolean;
  isArchived: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const venueReadOnly = useReadOnly();
  const [isEditingRoomName, setIsEditingRoomName] = useState(false);
  const [roomNameInput, setRoomNameInput] = useState(room.name);
  const [roomAddressInput, setRoomAddressInput] = useState(room.address ?? "");
  const [roomMapUrlInput, setRoomMapUrlInput] = useState(room.map_url ?? "");
  const [isSavingRoomName, setIsSavingRoomName] = useState(false);
  const [roomNameError, setRoomNameError] = useState<string | null>(null);
  const [confirmingDeleteRoom, setConfirmingDeleteRoom] = useState(false);
  const [roomUsageInfo, setRoomUsageInfo] = useState<{ events: number; reservations: number; history: boolean } | null>(null);
  const [isDeletingRoom, setIsDeletingRoom] = useState(false);
  const [deleteRoomError, setDeleteRoomError] = useState<string | null>(null);
  const [isRestoringRoom, setIsRestoringRoom] = useState(false);
  const [restoreRoomError, setRestoreRoomError] = useState<string | null>(null);

  async function handleSaveRoomName(e: React.FormEvent) {
    e.preventDefault();
    setRoomNameError(null);
    setIsSavingRoomName(true);
    try {
      await updateRoomViaApi(room.id, { name: roomNameInput, address: roomAddressInput, map_url: roomMapUrlInput }, managerToken);
      setIsEditingRoomName(false);
      router.refresh();
    } catch (err) {
      setRoomNameError(errorMessage(err, "Не успеа зачувувањето. Обидете се повторно."));
    } finally {
      setIsSavingRoomName(false);
    }
  }

  const roomInUse = roomUsageInfo !== null && (roomUsageInfo.events > 0 || roomUsageInfo.reservations > 0);

  function startDeleteRoomConfirm() {
    setDeleteRoomError(null);
    setConfirmingDeleteRoom(true);
    roomUsage(room.id, todayIn(VENUE_TIME_ZONE))
      .then(setRoomUsageInfo)
      .catch(() => setRoomUsageInfo(null));
  }

  async function handleDeleteRoom() {
    setDeleteRoomError(null);
    setIsDeletingRoom(true);
    try {
      await deleteRoomViaApi(room.id, managerToken);
      router.push("/venue/tables");
      router.refresh();
    } catch (err) {
      setDeleteRoomError(errorMessage(err, "Не успеа бришењето на просторијата. Обидете се повторно."));
      setIsDeletingRoom(false);
    }
  }

  async function handleRestoreRoom() {
    setRestoreRoomError(null);
    setIsRestoringRoom(true);
    try {
      await restoreRoomViaApi(room.id, managerToken);
      router.refresh();
    } catch (err) {
      setRestoreRoomError(errorMessage(err, "Не успеа враќањето на просторијата. Обидете се повторно."));
    } finally {
      setIsRestoringRoom(false);
    }
  }

  const buttons = canEdit ? (
    <>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => {
          setRoomNameError(null);
          setRoomNameInput(room.name);
          setRoomAddressInput(room.address ?? "");
          setRoomMapUrlInput(room.map_url ?? "");
          setIsEditingRoomName(true);
        }}
        aria-label="Преименувај просторија"
      >
        <Icon name="edit" size="sm" />
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        style={{ color: "var(--bad)" }}
        onClick={startDeleteRoomConfirm}
        aria-label="Избриши просторија"
      >
        <Icon name="trash" size="sm" />
      </button>
    </>
  ) : null;

  const notes = (
    <>
      {isArchived ? (
        <p className="rp-presets-note" role="status" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          Оваа сала е архивирана: останува на минатите настани и резервации, но не се нуди за нови.
          {isManager ? (
            <button type="button" className="btn btn-gold" disabled={isRestoringRoom} onClick={() => void handleRestoreRoom()}>
              {isRestoringRoom ? "Се враќа..." : "Врати"}
            </button>
          ) : null}
        </p>
      ) : !isManager && !venueReadOnly ? (
        <ManagerNote className="rp-presets-note" role="status">
          Распоредот на салата го менува само менаџер.
        </ManagerNote>
      ) : null}
      {restoreRoomError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{restoreRoomError}</p> : null}
      {isEditingRoomName ? (
        <form onSubmit={handleSaveRoomName} className="rp-presets">
          <div className="ev-field" style={{ flex: "0 1 260px" }}>
            <label className="lab-s" htmlFor="room-name">
              Име на просторијата
            </label>
            <input
              id="room-name"
              className="fld"
              value={roomNameInput}
              onChange={(e) => setRoomNameInput(e.target.value)}
              required
            />
          </div>
          <div className="ev-field" style={{ flex: "1 1 260px" }}>
            <label className="lab-s" htmlFor="room-address">
              Адреса (опционално)
            </label>
            <input id="room-address" className="fld" value={roomAddressInput} onChange={(e) => setRoomAddressInput(e.target.value)} maxLength={1000} />
          </div>
          <div className="ev-field" style={{ flex: "1 1 260px" }}>
            <label className="lab-s" htmlFor="room-map-url">
              Линк до мапа (опционално)
            </label>
            <input id="room-map-url" className="fld" placeholder="https://..." value={roomMapUrlInput} onChange={(e) => setRoomMapUrlInput(e.target.value)} maxLength={2000} />
          </div>
          <button type="submit" className="btn btn-gold" disabled={isSavingRoomName}>
            {isSavingRoomName ? "Се зачувува..." : "Зачувај"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setIsEditingRoomName(false)} disabled={isSavingRoomName}>
            Откажи
          </button>
        </form>
      ) : null}
      {roomNameError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{roomNameError}</p> : null}

      {confirmingDeleteRoom ? (
        <p className="rp-presets-note" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {/* 0189: a hall with upcoming events or reservations isn't deleted; they're moved first. */}
          {/* 0190: a hall with any history is archived, never deleted with it. */}
          {roomInUse && roomUsageInfo
            ? `Во оваа просторија има ${roomUsageInfo.events} ${roomUsageInfo.events === 1 ? "закажан настан" : "закажани настани"} и ${roomUsageInfo.reservations} ${roomUsageInfo.reservations === 1 ? "идна резервација" : "идни резервации"} - прво преместете ги.`
            : !isManager
              ? "Просторија може да избрише само менаџер."
              : roomUsageInfo?.history
                ? "Да се отстрани просторијата? Има минати настани или резервации, па ќе се архивира: останува на нив, но не се нуди за нови. Може да ја вратите."
                : "Да се избрише просторијата?"}
          {roomInUse || !isManager ? null : (
            <button
              type="button"
              onClick={() => void handleDeleteRoom()}
              disabled={isDeletingRoom}
              className="btn btn-ghost"
              style={{ color: "var(--bad)" }}
            >
              {isDeletingRoom ? "Се брише..." : "Да, избриши"}
            </button>
          )}
          <button type="button" onClick={() => setConfirmingDeleteRoom(false)} disabled={isDeletingRoom} className="btn btn-ghost">
            {roomInUse || !isManager ? "Во ред" : "Откажи"}
          </button>
        </p>
      ) : null}
      {deleteRoomError ? <p style={{ color: "var(--bad)", fontSize: "var(--fs-md)", margin: 0 }}>{deleteRoomError}</p> : null}
    </>
  );

  return { buttons, notes };
}
