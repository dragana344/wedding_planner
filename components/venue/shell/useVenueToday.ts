"use client";

import { useEffect, useState } from "react";
import { msUntilNextMidnightIn, todayIn } from "@/lib/date";

/**
 * The venue's "today" (Skopje, decision 8) for a screen that stays open: it
 * moves on at midnight, and is re-read whenever the tab comes back (a laptop
 * woken the next morning, a phone unlocked), when timers may not have run.
 */
export function useVenueToday(): string {
  const [today, setToday] = useState(() => todayIn());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      setToday(todayIn());
      clearTimeout(timer);
      timer = setTimeout(sync, msUntilNextMidnightIn() + 1000);
    };
    const onVisible = () => {
      if (document.visibilityState !== "hidden") sync();
    };
    sync();
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return today;
}
