import type { ActionResult } from "@/lib/admin/actions";

export const REQUEST_FAILED = "Акцијата не успеа. Обидете се повторно.";

/**
 * Calls an admin Server Action. A request that never got an answer (no
 * network, a body over the limit, a server error) comes back as a refusal, so
 * the form always leaves its "pending" state and says what happened.
 */
export async function attempt<T>(action: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, error: REQUEST_FAILED };
  }
}
