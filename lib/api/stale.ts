// lib/api/stale.ts
//
// Group D decision 3: two people editing the same thing. Every edit request
// sends the `updated_at` it loaded; when the stored row has moved on since,
// the save is refused with HTTP 409 and the fresh row, so the screen can show
// the new version next to what the person typed (their text is never lost).

import { NextResponse } from "next/server";

export const STALE_MESSAGE = "Некој друг го измени ова во меѓувреме.";

/** The 409 for a save made from an older version; `current` is the row as it is now. */
export function staleResponse<T>(current: T): NextResponse {
  return NextResponse.json({ error: STALE_MESSAGE, current }, { status: 409 });
}

/** Thrown by lib code when the row changed after the caller loaded it. */
export class StaleError<T = unknown> extends Error {
  constructor(readonly current: T) {
    super(STALE_MESSAGE);
  }
}

/** Runs a route body, answering a thrown StaleError with `staleResponse`. */
export async function refuseStale(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof StaleError) return staleResponse(err.current);
    throw err;
  }
}

// One instant, whatever the spelling ("…+00:00" or "…Z"), down to Postgres'
// microseconds — Date alone would drop the last three digits.
function instantKey(value: string): string {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return value;
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  return `${Math.floor(ms / 1000)}.${fraction.padEnd(6, "0").slice(0, 6)}`;
}

/**
 * True when `loaded` (the `updated_at` the request sent) is not the row's
 * `stored` one. A request that sent none is never stale: old tabs and
 * scripts keep working, last write wins as before.
 */
export function isStale(loaded: string | null | undefined, stored: string | null | undefined): boolean {
  if (!loaded || !stored) return false;
  return loaded !== stored && instantKey(loaded) !== instantKey(stored);
}
