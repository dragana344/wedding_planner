import type { MetadataRoute } from "next";
import { PUBLIC_PATHS, siteUrl } from "@/lib/site";

// The pages search engines may show; the panels and the guests' links stay out (app/robots.ts).
export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_PATHS.map((path) => ({ url: siteUrl(path) }));
}
