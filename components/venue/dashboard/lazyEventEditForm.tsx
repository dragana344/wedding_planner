"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Icon } from "@/components/venue/shell/Icon";
import { reportClientError } from "@/lib/report-error";

// The event form is large and only shown inside a modal, so the list pages
// load it separately. The chunk is fetched when the browser is idle after the
// list shows, and again (a no-op once loaded) when the pointer or focus
// reaches the list, so by the time someone opens an event it is normally
// there. On a slow line the open modal shows the same "Се вчитува..." line
// the manager form already uses while its details load.
const loadEventEditForm = () => import("./EventEditForm");

type EventEditFormComponent = Awaited<ReturnType<typeof loadEventEditForm>>["EventEditForm"];

/**
 * In the form's place when its chunk did not load (no signal, or a tab from
 * before a deploy). React keeps a failed lazy load for good, so only a
 * refresh helps; thrown instead, it would take the whole page down.
 */
function EventFormNotLoaded({ event, onClose }: { event: { couple_names: string }; onClose: () => void }) {
  return (
    <div className="ev-sections">
      <div className="modal-head ev-head">
        <h2>{event.couple_names}</h2>
        <button type="button" onClick={onClose} aria-label="Затвори" className="modal-close">
          <Icon name="x" size="sm" />
        </button>
      </div>
      <p role="alert">Формата не се вчита. Освежете ја страницата и обидете се повторно.</p>
      <div>
        <button type="button" className="btn btn-gold" onClick={() => window.location.reload()}>
          Освежи
        </button>
      </div>
    </div>
  );
}

const loadFormOrNotice = (): Promise<EventEditFormComponent> =>
  loadEventEditForm().then(
    (m) => m.EventEditForm,
    (error: Error) => {
      reportClientError(error);
      return EventFormNotLoaded;
    },
  );

export const LazyEventEditForm = dynamic(loadFormOrNotice, {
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
