import { PLACEHOLDERS } from "@/lib/legal/facts";

/** The same on every deployment, so a preview never competes with the site in search results. */
const SITE_URL = `https://${PLACEHOLDERS.domain}`;

/** A page's one main address (its `canonical` link), whatever address it was opened with. */
export function siteUrl(path: string): string {
  return path === "/" ? SITE_URL : SITE_URL + path;
}

/** Every page anyone may open, for sitemap.xml. Each names itself in its `canonical`. */
export const PUBLIC_PATHS = [
  "/",
  "/primer-pokana",
  "/signup",
  "/login",
  "/privacy",
  "/terms",
  "/dpa",
  "/en/privacy",
  "/en/terms",
  "/en/dpa",
] as const;
