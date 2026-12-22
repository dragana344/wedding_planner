"use client";

import { useEffect } from "react";

/** Sets the document's language while it is on the page: screen readers choose their voice by it. */
export function DocumentLanguage({ lang }: { lang: string }) {
  useEffect(() => {
    const before = document.documentElement.lang;
    document.documentElement.lang = lang;
    return () => {
      document.documentElement.lang = before;
    };
  }, [lang]);
  return null;
}
