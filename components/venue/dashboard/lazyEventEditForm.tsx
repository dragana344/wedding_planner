"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";

// The event form is large and only shown inside a modal, so the list pages
// load it separately. The chunk is fetched when the browser is idle after the
// list shows, and again (a no-op once loaded) when the pointer or focus
// reaches the list, so by the time someone opens an event it is normally
// there. On a slow line the open modal shows the same "Се вчитува..." line
// the manager form already uses while its details load.
const loadEventEditForm = () => import("./EventEditForm");

export const LazyEventEditForm = dynamic(() => loadEventEditForm().then((m) => m.EventEditForm), {
  loading: () => (
    <p className="ev-hint" role="status">
      Се вчитува...
    </p>
  ),
});

/** Fetches the form chunk without rendering it. Safe to call repeatedly. */
export function preloadEventEditForm() {
  // A failed preload costs nothing: opening the modal asks for the chunk again.
  loadEventEditForm().catch(() => {});
}

/** Preloads the form once the browser is idle after the list mounted. */
export function usePreloadEventEditForm() {
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preloadEventEditForm);
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preloadEventEditForm, 1500);
    return () => window.clearTimeout(id);
  }, []);
}
