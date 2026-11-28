// Browser side of the space rule (0186): the forms ask POST
// /api/venue/space-check before saving, so staff see what is in the way
// first. No "server-only": imported from "use client" components.
import type { SpaceCheckInput } from "@/lib/venue/space";

/** The message naming what is in the way, or null when there is space. */
export async function checkSpaceViaApi(input: SpaceCheckInput, signal?: AbortSignal): Promise<string | null> {
  const response = await fetch("/api/venue/space-check", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Проверката не успеа.");
  return (data?.conflict as string | null) ?? null;
}
