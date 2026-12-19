"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * The address's #hash, "" on the server and on the first render. One page can
 * host more than one step (/couple/guests: the list, #invites, #reminder), so
 * the sidebar, the step text and the step bar all read the same value.
 */
export function useHash(): string {
  const pathname = usePathname();
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    read();
    window.addEventListener("hashchange", read);
    // A <Link> to #hash on the same page uses history.pushState, which fires no hashchange: re-read after any click.
    const onClick = () => window.setTimeout(read, 0);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", read);
      document.removeEventListener("click", onClick);
    };
  }, [pathname]);
  return hash;
}
