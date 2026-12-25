"use client";

import { createContext, useContext } from "react";

/**
 * What the page may still change:
 * - false: everything. Also outside a provider.
 * - true: nothing — the couple's "memories" period after the event (group A
 *   task 2), or a read-only venue.
 * - "deletable": a section the package does not include. Nothing is added or
 *   changed there, but what is in it can still be deleted, as on the server
 *   (lib/api/handler.ts and the database's entitlement triggers).
 */
const ReadOnlyContext = createContext<boolean | "deletable">(false);

export const ReadOnlyProvider = ReadOnlyContext.Provider;

/** Forms check it to hide their add/edit controls; the server refuses the writes either way. */
export function useReadOnly(): boolean {
  return useContext(ReadOnlyContext) !== false;
}

/** The delete buttons' own check: see "deletable" above. */
export function useCanDelete(): boolean {
  return useContext(ReadOnlyContext) !== true;
}
