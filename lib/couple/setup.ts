import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import type { FeatureMap } from "@/lib/entitlements/features";
import type { CoupleEventSummary } from "./dashboard";
import { buildSetupSteps, type SetupProgress } from "./setup-steps";
import { listLocations } from "./locations";

/** The guided setup for one event, from the summary the couple layout already loads. */
export async function getSetupProgress(summary: CoupleEventSummary, features: FeatureMap): Promise<SetupProgress> {
  const [{ data, error }, locations] = await Promise.all([
    createServiceRoleClient().from("events").select("seating_confirmed_at").eq("id", summary.id).single(),
    listLocations(summary.id),
  ]);
  if (error) throw error;
  const confirmed = (data?.seating_confirmed_at ?? {}) as Record<string, string | null>;
  const unconfirmed = summary.rooms.filter((room) => !confirmed[room.id]);
  const firstRoom = unconfirmed[0] ?? summary.rooms[0];

  return buildSetupSteps(
    {
      guestCountEstimate: summary.guest_count_estimate,
      hasContact: Boolean(summary.contact_email || summary.contact_email_2 || summary.contact_phone),
      hasMenu: summary.menus.length > 0,
      agendaCount: summary.agendaCount,
      locationCount: locations.length,
      guestTotal: summary.guestStats.total,
      hasInvitation: summary.hasInvitation,
      invitationsSent: summary.guestStats.invitationsSent,
      roomCount: summary.rooms.length,
      confirmedRoomCount: summary.rooms.length - unconfirmed.length,
      seatingHref: firstRoom ? `/couple/seating/${firstRoom.id}` : "/couple",
    },
    features,
  );
}
