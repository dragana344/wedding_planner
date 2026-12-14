"use client";

import { useEffect, useRef } from "react";

// What is open, innermost last: Escape closes only the topmost one.
const openLayers: symbol[] = [];

/** Closes a window or an enlarged photo on Escape, unless another one is open above it. */
export function useEscapeClose(onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const id = Symbol("layer");
    openLayers.push(id);
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape" && openLayers[openLayers.length - 1] === id) onCloseRef.current();
    }
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      const at = openLayers.indexOf(id);
      if (at !== -1) openLayers.splice(at, 1);
    };
  }, []);
}
