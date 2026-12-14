import "server-only";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createServiceRoleClient } from "@/lib/supabase/service-role";

// Shared by every lib/admin/*-actions-core.ts module. Each core is wrapped
// in adminAction (guard -> validate -> run -> audit) and is also called
// directly by its DB test.

/** The service-role client the admin action cores write with. */
export const db = () => createServiceRoleClient();

// revalidatePath throws outside a request (e.g. a core's own DB test calls
// it directly, with no Next.js render/request under it).
export function revalidatePathSafe(path: string, type?: "layout"): void {
  try {
    revalidatePath(path, type);
  } catch {
    /* outside a request (tests) */
  }
}

// `data?: T | null` (not just `T`) because a Postgrest/RPC/Auth response's
// data field is typed as `T | null` even on success (e.g. `.maybeSingle()`
// when nothing matches) and is always `null` on the failure branch —
// narrowing to non-nullable `T` here would make TS reject the real client
// return types. Without a data field, T is void.
export async function check<T = void>(p: PromiseLike<{ error: unknown; data?: T | null }>): Promise<T> {
  const { error, data } = await p;
  if (error) throw error;
  return data as T;
}

/** The e-mail an admin types for an Auth account (a new admin, a venue's sign-in). */
export const adminEmail = z.string({ error: "Внесете важечка е-пошта." }).trim().toLowerCase().email("Внесете важечка е-пошта.").max(320, "Е-поштата е предолга.");

export const LIMIT_MSG = "Лимитот мора да е цел број од 0 до 1.000.000.";
