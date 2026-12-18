import { notFound } from "next/navigation";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { coupleSeatingActionsFor } from "@/lib/couple/seating";
import { coupleSeatingClientActions } from "@/lib/couple/seating-client-actions";
import { EventSeatingPage } from "@/components/venue/dashboard/EventSeatingPage";
import { listEventLayoutElements } from "@/lib/venue/floorplan";
import { listTableTypes } from "@/lib/venue/rooms";
import { getRoomSeating } from "@/lib/seating/seats";
import { effectiveSeatingSelfEditEnabled, SEATING_SELF_EDIT_DISABLED_NOTICE } from "@/lib/seating/self-edit";
import { eventHasFeature } from "@/lib/entitlements/server";
import { getVenueLogoUrl } from "@/lib/venue/venue-profile";
import { StepBar } from "@/components/couple/steps/StepBar";
import { getStepFlow } from "@/lib/couple/step-flow-server";
import { couplePageAccess } from "@/lib/couple/page-access";

export default async function CoupleSeatingPage({ params }: { params: Promise<{ roomId: string }> }) {
  const { roomId } = await params;
  const { eventId, readOnly } = await couplePageAccess();
  const client = createServiceRoleClient();

  const { data: room } = await client.from("rooms").select("*").eq("id", roomId).single();
  const { data: event } = await client.from("events").select("venue_id, couple_names, seating_self_edit_enabled, seating_mode").eq("id", eventId).single();
  if (!room || !event) notFound();
  // Project B §3: a mini-event never gets a seating editor, not even a
  // read-only one — reaching this route directly (e.g. a stale link) is a
  // plain 404, same as any other room this event isn't assigned to.
  if (event.seating_mode === "mini") notFound();

  const { data: eventRoomLink, error: eventRoomLinkError } = await client
    .from("event_rooms")
    .select("room_id")
    .eq("event_id", eventId)
    .eq("room_id", room.id)
    .maybeSingle();
  if (eventRoomLinkError) throw eventRoomLinkError;
  if (!eventRoomLink) notFound();

  const { data: venue, error: venueError } = await client
    .from("venues")
    .select("couple_seating_self_edit_enabled")
    .eq("id", event.venue_id)
    .single();
  if (venueError) throw venueError;
  const selfEditEnabled = effectiveSeatingSelfEditEnabled(venue.couple_seating_self_edit_enabled, event.seating_self_edit_enabled);

  const serverActions = coupleSeatingActionsFor(eventId);
  const fixedElements = await serverActions.listFixedElements(room.id);
  const tableTypes = await listTableTypes(room.id, client);
  const [canPrintQr, hasSeating] = await Promise.all([eventHasFeature(eventId, "print_qr"), eventHasFeature(eventId, "seating")]);
  const logoUrl = await getVenueLogoUrl(event.venue_id, client);
  // Step 4 of the organisation steps: the same ВРАТИ НАЗАД / ПОНАТАМУ bar as the other steps (the plan itself is untouched).
  const flow = await getStepFlow(eventId).catch(() => null);
  const stepBar = flow ? <StepBar n={3} flow={flow} /> : null;

  if (!selfEditEnabled || readOnly || !hasSeating) {
    // §4, self-editing off: no draft, no reset-to-baseline, read-only — the
    // current live layout (not the organizer's possibly-stale draft) is shown.
    // Otherwise (event over, venue read-only, or not in the package) it is the
    // organizer's own plan, only read: opening the page writes nothing, and
    // the shell's banner already says why it can't be changed.
    const initialLayoutElements = selfEditEnabled
      ? await serverActions.listLayoutElements(eventId, room.id)
      : await listEventLayoutElements(eventId, room.id, client);
    const seating = await getRoomSeating(eventId, room.id);
    return (
      <EventSeatingPage
        eventId={eventId}
        eventName={event.couple_names}
        room={room}
        initialFixedElements={fixedElements}
        initialLayoutElements={initialLayoutElements}
        initialTableTypes={tableTypes}
        initialSeating={seating}
        printLinks={{ plan: "/couple/seating/print", qr: canPrintQr ? "/couple/seating/print?view=qr" : undefined }}
        actions={coupleSeatingClientActions}
        skipInitialization
        viewOnly
        viewOnlyNotice={selfEditEnabled ? undefined : SEATING_SELF_EDIT_DISABLED_NOTICE}
        backHref="/couple"
        backLabel="← Назад кон почетна"
        logoUrl={logoUrl}
        look="couple"
        footer={stepBar}
      />
    );
  }

  // Server-side: ensures the standard layout is copied in and an undo
  // snapshot is captured before the client component ever mounts, so the
  // couple's client actions (Step above) never need to do either themselves.
  const initialLayoutElements = await serverActions.initializeFromStandard(eventId, room.id);
  await serverActions.captureSnapshot(eventId, room.id);
  const seating = await getRoomSeating(eventId, room.id);

  return (
    <EventSeatingPage
      eventId={eventId}
      eventName={event.couple_names}
      room={room}
      initialFixedElements={fixedElements}
      initialLayoutElements={initialLayoutElements}
      initialTableTypes={tableTypes}
      initialSeating={seating}
      printLinks={{ plan: "/couple/seating/print", qr: canPrintQr ? "/couple/seating/print?view=qr" : undefined }}
      actions={coupleSeatingClientActions}
      skipInitialization
      backHref="/couple"
      backLabel="← Назад кон почетна"
      logoUrl={logoUrl}
      look="couple"
      footer={stepBar}
    />
  );
}
