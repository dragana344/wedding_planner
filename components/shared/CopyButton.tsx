"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Copies `text` and says so on the button for two seconds. When the browser
 * refuses, it says that too, so nobody sends an empty message.
 */
export function CopyButton({ text, label, className = "btn btn-ghost", disabled }: { text: string; label: string; className?: string; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  async function copy() {
    let next: "copied" | "failed" = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      next = "failed";
    }
    setState(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  }

  return (
    <button type="button" className={className} disabled={disabled} onClick={() => void copy()}>
      <span aria-live="polite">{state === "copied" ? "Копирано!" : state === "failed" ? "Не успеа копирањето" : label}</span>
    </button>
  );
}
