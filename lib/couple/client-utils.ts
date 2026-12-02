/**
 * A save the server refused with HTTP 409 because someone else changed the
 * item meanwhile (group D decision 3, lib/api/stale.ts). `current` is the
 * item as it is now, to show next to what the person typed.
 */
export class StaleSaveError<T = unknown> extends Error {
  constructor(
    message: string,
    readonly current: T,
  ) {
    super(message);
  }
}

export async function jsonOrThrow(response: Response) {
  const body = await response.json();
  if (response.status === 409 && body && body.current !== undefined) {
    throw new StaleSaveError(body.error ?? "Некој друг го измени ова во меѓувреме.", body.current);
  }
  if (!response.ok) throw new Error(body.error ?? "Барањето не успеа.");
  return body;
}
