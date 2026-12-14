import { log } from "@/lib/log";

// PERF-002: every list of a user-growable table is explicitly bounded.
// Supabase's API returns at most 1000 rows per request (project setting
// "Max rows"), so without an explicit bound a longer list would be cut
// silently. Realistic maxima are far below (a large wedding ~500 guests);
// reaching the bound logs a warning so it is noticed before users are.
export const MAX_LIST_ROWS = 1000;

export function checkListBound<T>(rows: T[] | null, list: string): T[] {
  const out = rows ?? [];
  if (out.length >= MAX_LIST_ROWS) log("warn", "list_bound_reached", { list, max: MAX_LIST_ROWS });
  return out;
}

/**
 * Every page of a query, MAX_LIST_ROWS at a time (the API's own cap), so a
 * long list is never cut silently. `page(from, to)` runs the query for one
 * inclusive row range; it must be ordered for the pages to line up. A hard
 * ceiling stays as a guard, logged when reached.
 */
const MAX_PAGES = 20;
export async function selectAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  list: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await page(i * MAX_LIST_ROWS, (i + 1) * MAX_LIST_ROWS - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < MAX_LIST_ROWS) return rows;
  }
  log("warn", "list_bound_reached", { list, max: MAX_PAGES * MAX_LIST_ROWS });
  return rows;
}
