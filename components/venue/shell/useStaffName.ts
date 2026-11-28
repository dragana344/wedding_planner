"use client";

import { useCallback, useEffect, useState } from "react";
import { normalizeStaffName } from "@/lib/venue/staff-name";

// Decision 6: the staff member's own name, remembered on this device so a
// quick tap (Откажи, Зафатена, ...) doesn't ask every time. Only a
// convenience: blocked or cleared storage just means asking again.

const KEY = "venue.staffName";
const CHANGED = "venue-staff-name";

export function readRememberedStaffName(): string {
  try {
    return normalizeStaffName(window.localStorage.getItem(KEY)) ?? "";
  } catch {
    return "";
  }
}

export function rememberStaffName(name: string): void {
  try {
    window.localStorage.setItem(KEY, name);
  } catch {
    // Private window / blocked storage: kept for this page only.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** The remembered name ("" when none) and a setter that remembers it; in step across open forms and tabs. */
export function useStaffName(): [string, (name: string) => void] {
  const [name, setName] = useState("");
  useEffect(() => {
    const sync = () => setName(readRememberedStaffName());
    sync();
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const remember = useCallback((next: string) => {
    setName(next);
    rememberStaffName(next);
  }, []);
  return [name, remember];
}
