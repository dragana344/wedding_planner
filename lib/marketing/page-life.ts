import "server-only";
import { unstable_cache } from "next/cache";

// Next.js keeps a page for the shortest time any cached read in it asked for.
const oneSecond = unstable_cache(async () => true, ["short-lived-page"], { revalidate: 1 });

/**
 * For a page made without data it should show: its copy is replaced at the next
 * visit instead of standing for the page's full time. The deploy's own copy is
 * always such a page, because the build has no database key.
 */
export async function keepPageOnlyBriefly(): Promise<void> {
  try {
    await oneSecond();
  } catch {
    /* outside a request (tests) */
  }
}
