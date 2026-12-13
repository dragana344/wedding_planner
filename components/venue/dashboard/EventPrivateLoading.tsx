"use client";

/** What the manager-only sections need to know about the private details (0117) loading in the host. */
export type PrivateDetailsState = { loaded: boolean; failed: boolean; onRetry?: () => void };

export function PrivateLoading({ failed, onRetry }: { failed: boolean; onRetry?: () => void }) {
  if (!failed) return <p className="ev-hint">Се вчитува...</p>;
  return (
    <p role="alert" className="ev-hint" style={{ color: "var(--bad)" }}>
      Податоците не можеа да се вчитаат.{" "}
      {onRetry ? (
        <button type="button" className="btn btn-ghost" onClick={onRetry}>
          Обиди се повторно
        </button>
      ) : null}
    </p>
  );
}
