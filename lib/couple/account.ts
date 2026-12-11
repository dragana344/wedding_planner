import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { hashSessionToken } from "@/lib/couple/session-hash";

// Group D 4b: the "Сметка" page. A session belongs either to the couple's
// main login (event_credentials) or to one organizer (0217); each changes
// only their own password.

export interface CoupleAccount {
  username: string;
  /** "main" = the couple's shared login, "full" = an organizer with the couple's rights. */
  access: "main" | "full";
  /** Full organizer only. */
  organizerId?: string;
  fullName?: string | null;
  email?: string | null;
  phone?: string | null;
}

export const WRONG_CURRENT_PASSWORD_ERROR = "Тековната лозинка не е точна.";
export const PASSWORD_CHANGE_LOCKED_ERROR = "Премногу неуспешни обиди. Обидете се повторно за 15 минути.";

/** The session row behind the cookie; null when it is gone or belongs to another event. */
async function sessionLogin(eventId: string, token: string): Promise<{ tokenHash: string; organizerId: string | null } | null> {
  const tokenHash = await hashSessionToken(token);
  const { data, error } = await createServiceRoleClient()
    .from("couple_sessions")
    .select("organizer_id")
    .eq("token", tokenHash)
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) throw error;
  return data ? { tokenHash, organizerId: data.organizer_id } : null;
}

/** Whose login this session is. */
export async function getCoupleAccount(eventId: string, token: string): Promise<CoupleAccount | null> {
  const session = await sessionLogin(eventId, token);
  if (!session) return null;
  const client = createServiceRoleClient();
  if (session.organizerId) {
    const { data, error } = await client.from("event_co_organizers").select("id, username, access, full_name, email, phone").eq("id", session.organizerId).maybeSingle();
    if (error) throw error;
    // A leftover side-limited row (retired, 0226) has no account.
    if (!data || data.access !== "full") return null;
    return {
      username: data.username,
      organizerId: data.id,
      access: "full",
      fullName: data.full_name,
      email: data.email,
      phone: data.phone,
    };
  }
  const { data, error } = await client.from("event_credentials").select("username").eq("event_id", eventId).maybeSingle();
  if (error) throw error;
  return data ? { username: data.username, access: "main" } : null;
}

/**
 * Changes the password of the login this session belongs to (0203
 * change_couple_password): the current password is checked like a login, so
 * wrong ones count towards the lockout, and every other session of the same
 * login ends. "session": the cookie's session no longer exists.
 */
export async function changeCouplePassword(
  eventId: string,
  token: string,
  input: { currentPassword: string; newPassword: string },
): Promise<{ ok: true } | { errorCode: "invalid" | "locked" | "session" }> {
  const session = await sessionLogin(eventId, token);
  if (!session) return { errorCode: "session" };
  const { data, error } = await createServiceRoleClient().rpc("change_couple_password", {
    p_event_id: eventId,
    p_organizer_id: session.organizerId,
    p_current: input.currentPassword,
    p_new: input.newPassword,
    p_keep_session: session.tokenHash,
  });
  if (error) throw error;
  if (data === null) return { ok: true };
  return { errorCode: data === "locked" ? "locked" : "invalid" };
}
