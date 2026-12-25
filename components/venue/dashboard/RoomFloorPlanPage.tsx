"use client";

import { useReadOnly } from "@/components/shared/ReadOnlyContext";
import { useFeatureLocked } from "@/components/shared/LockedFeaturesContext";
import { LockedBanner } from "@/components/entitlements/LockedBanner";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/venue/shell/Icon";
import {
  listFixedElements,
  listRoomLayoutElements,
  type FixedElement,
  type RoomLayoutElement,
} from "@/lib/venue/floorplan";
import type { Room, TableType } from "@/lib/venue/rooms";
import { useManagerElevation } from "@/components/venue/shell/ManagerElevationContext";
import { useRoomTableTypes } from "./useRoomTableTypes";
import { useRoomViewport } from "./useRoomViewport";
import { useRoomHistory } from "./useRoomHistory";
import { useRoomPresets } from "./useRoomPresets";
import { useRoomSizeLock } from "./useRoomSizeLock";
import { useRoomIdentity } from "./useRoomIdentity";
import { useRoomElements } from "./useRoomElements";

/**
 * The hall's plan editor. This component owns only what the parts share: the
 * element lists, the selection, the room's current size and the refetch. Each
 * job (table types, viewport, history, presets, size and unlock, the room
 * itself, the elements) is one hook in its own file with its state, effects,
 * handlers and markup. The hooks are called here, in this order, so the
 * effects run in the same order as when this was one body.
 */
export function RoomFloorPlanPage({
  venueId,
  room,
  rooms,
  initialFixedElements,
  initialLayoutElements,
  initialTableTypes,
}: {
  venueId: string;
  room: Room;
  /** Every room in the venue, for the room-switcher dropdown. */
  rooms: Room[];
  initialFixedElements: FixedElement[];
  initialLayoutElements: RoomLayoutElement[];
  initialTableTypes: TableType[];
}) {
  const router = useRouter();
  const venueReadOnly = useReadOnly();
  const [fixedElements, setFixedElements] = useState(initialFixedElements);
  const [layoutElements, setLayoutElements] = useState(initialLayoutElements);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [widthCm, setWidthCm] = useState(room.width_cm);
  const [heightCm, setHeightCm] = useState(room.height_cm);
  // 0189/0190: every change to the hall's plan goes through a manager route;
  // without a manager login the plan is only shown (and printed). An
  // archived hall (0190) is only shown until it is restored.
  const { managerName, isOwner, token: managerToken } = useManagerElevation();
  const isManager = managerName !== null && !venueReadOnly;
  const isArchived = Boolean(room.archived_at);
  const canEdit = isManager && !isArchived;
  // Without the hall editor in the package the plan itself is only shown (the
  // database refuses its changes, 0049); the hall keeps its name and address.
  const planLocked = useFeatureLocked("floor_plan");
  const canEditPlan = canEdit && !planLocked;

  const tableTypes = useRoomTableTypes({ roomId: room.id, managerToken, layoutElements, initialTableTypes });
  const viewport = useRoomViewport({ roomId: room.id, venueId, widthCm, heightCm });
  const presets = useRoomPresets({ roomId: room.id, managerToken, canEdit: canEditPlan });
  const history = useRoomHistory({ roomId: room.id, managerToken, canEdit: canEditPlan, setLayoutElements, setFixedElements });

  async function refresh() {
    setFixedElements(await listFixedElements(room.id));
    setLayoutElements(await listRoomLayoutElements(room.id));
    await presets.reload();
    await history.reload();
  }

  // The initial*Elements props only reflect the state at the moment this page
  // was server-rendered. Next.js's client-side Router Cache can restore a
  // stale snapshot of this render on browser back/forward navigation without
  // re-fetching, so this page's own data can silently go out of date. Fetch
  // fresh directly from Supabase on every mount to guarantee the canvas
  // always reflects the true current layout, independent of that cache.
  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.id]);

  const sizeLock = useRoomSizeLock({
    roomId: room.id,
    managerToken,
    isManager,
    isOwner,
    canEdit: canEditPlan,
    initialWidthCm: room.width_cm,
    initialHeightCm: room.height_cm,
    fixedElements,
    layoutElements,
    onResized: (w, h) => {
      setWidthCm(w);
      setHeightCm(h);
      viewport.refit(w, h);
    },
  });
  const { isUnlocked } = sizeLock;
  const identity = useRoomIdentity({ room, managerToken, isManager, isArchived, canEdit });
  const elements = useRoomElements({
    roomId: room.id,
    managerToken,
    canEdit: canEditPlan,
    isUnlocked,
    widthCm,
    heightCm,
    fixedElements,
    layoutElements,
    selectedId,
    setSelectedId,
    refresh,
    tableTypes,
    watermarkUrl: viewport.logoUrl,
    zoom: viewport.zoom,
  });

  return (
    <div className="wrap">
      <Link href="/venue/tables" className="back-link rp-back">
        <Icon name="left" size="sm" /> <span className="wide-only">Простории</span>
        <span className="phone-only">Назад кон простории</span>
      </Link>
      {planLocked ? <LockedBanner audience="venue" message="Уредувањето на планот на салата не е вклучено во вашиот пакет." /> : null}

      <section className="panel rp-panel rp-clean">
        <div className="panel-h">
          <div className="rp-head-room">
            <select
              className="rp-room-switch"
              aria-label="Префрли просторија"
              value={room.id}
              onChange={(e) => router.push(`/venue/rooms/${e.target.value}/floor-plan`)}
            >
              {rooms
                .filter((r) => !r.archived_at || r.id === room.id)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.archived_at ? `${r.name} (архивирана)` : r.name}
                  </option>
                ))}
            </select>
            <span className="rp-dims-badge">
              <Icon name="expand" size="sm" /> {widthCm / 100} м × {heightCm / 100} м
            </span>
            {identity.buttons}
          </div>
          <div className="qb-floor-actions">
            <Link href={`/venue/rooms/${room.id}/print`} className="btn btn-ghost" target="_blank">
              <Icon name="copy" size="sm" /> Печати план
            </Link>
            {sizeLock.lockButton}
          </div>
        </div>

        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 14 }}>
          {identity.notes}
          {sizeLock.block}
          {canEditPlan && isUnlocked ? null : (
            <p className="muted phone-only">
              Големина на просторијата: {widthCm / 100} м × {heightCm / 100} м
            </p>
          )}
          {presets.renderBlock(isUnlocked, refresh)}
          {elements.palette}
          {elements.error}
          {tableTypes.error}
        </div>

        <div className="rp-canvas-toolbar">
          {history.controls}
          {viewport.controls}
          {history.error}
        </div>

        {viewport.frame(elements.canvas)}
      </section>

      {elements.addModal}
      {tableTypes.editModal}
    </div>
  );
}
