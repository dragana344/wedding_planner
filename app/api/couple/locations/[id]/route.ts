import { NextResponse } from "next/server";
import { withCoupleEvent } from "@/lib/api/handler";
import { idParams, locationUpdateBody } from "@/lib/api/schemas";
import { refuseStale } from "@/lib/api/stale";
import { updateLocation, deleteLocation } from "@/lib/couple/locations";

export const PATCH = withCoupleEvent(
  ({ eventId, params, body }) =>
    refuseStale(async () => {
      const updated = await updateLocation(
        eventId,
        params.id,
        { label: body.label, address: body.address || null, map_url: body.map_url || null },
        body.updated_at,
      );
      return NextResponse.json(updated);
    }),
  { feature: "locations", params: idParams, body: locationUpdateBody, fallbackError: "Не успеа ажурирањето на локацијата." },
);

export const DELETE = withCoupleEvent(
  async ({ eventId, params }) => {
    await deleteLocation(eventId, params.id);
    return NextResponse.json({ ok: true });
  },
  { feature: "locations", params: idParams, fallbackError: "Не успеа бришењето на локацијата." },
);
