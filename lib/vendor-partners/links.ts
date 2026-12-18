// Partner links typed in the admin panel and shown on the public page. Client-safe.

/** The address as an http(s) link ("www.example.mk" gets https://), or null when it is anything else. */
export function webLink(value: string | null | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+:\d/.test(text) ? text : `https://${text.replace(/^\/+/, "")}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password || !/^[^.]+(\.[^.]+)+$/.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
