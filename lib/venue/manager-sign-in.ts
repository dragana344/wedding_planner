import "server-only";
import { createManagerElevation } from "@/lib/venue/manager-elevation";
import { getPasswordResetNoticeAt } from "@/lib/venue/managers";
import { logSecurityEvent } from "@/lib/log";

/**
 * Signs in a manager whose password was just checked (verifyVenueManager),
 * the same way from the menu and from the owner's acceptance of the terms:
 * the elevation token, the security log line, and the notice that support
 * reset this password. The returned object is what the panel keeps.
 */
export async function signInManager(venueId: string, who: { managerId: string; managerName: string; isOwner: boolean }) {
  const elevation = await createManagerElevation(venueId, who.managerId, who.managerName, who.isOwner);
  logSecurityEvent("manager_elevation_succeeded", { venue_id: venueId, manager_id: who.managerId });
  return {
    token: elevation.token,
    expiresAt: elevation.expiresAt.toISOString(),
    managerName: elevation.managerName,
    isOwner: elevation.isOwner,
    passwordResetNoticeAt: await getPasswordResetNoticeAt(who.managerId),
  };
}
