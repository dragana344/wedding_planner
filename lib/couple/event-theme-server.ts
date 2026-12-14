import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { lookupInvitationEvent } from "@/lib/couple/invitation-slug";

/** The couple's own colour pick for the event (null: the standard of its type). */
export async function getEventThemeId(eventId: string): Promise<string | null> {
  const { data, error } = await createServiceRoleClient().from("events").select("theme_id").eq("id", eventId).maybeSingle();
  if (error) throw error;
  return (data?.theme_id as string | null | undefined) ?? null;
}

/** The pick for the event behind a public invitation slug; null on any failure (the page then shows the standard). */
export async function getEventThemeIdBySlug(slug: string): Promise<{ eventId: string; themeId: string | null; eventType: string } | null> {
  const client = createServiceRoleClient();
  const { data: inv } = await lookupInvitationEvent(slug);
  if (!inv) return null;
  const { data: ev } = await client.from("events").select("theme_id, event_type").eq("id", inv.event_id).maybeSingle();
  if (!ev) return null;
  return { eventId: inv.event_id as string, themeId: (ev.theme_id as string | null) ?? null, eventType: ev.event_type as string };
}

export async function setEventThemeId(eventId: string, themeId: string | null): Promise<void> {
  const { error } = await createServiceRoleClient().from("events").update({ theme_id: themeId }).eq("id", eventId);
  if (error) throw error;
}
