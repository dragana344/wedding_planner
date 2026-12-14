// lib/api/schemas/params.ts
//
// Shared params and query schemas for dynamic routes.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

import { z } from "zod";
import { INVALID_ID_ERROR, ROOM_ID_REQUIRED_ERROR } from "@/lib/api/schemas/messages";
import { uuid, SLUG_RE, UUID_RE } from "@/lib/api/schemas/primitives";

// ---------------------------------------------------------------------------
// Params

export const idParams = z.object({ id: uuid });
export const subtaskParams = z.object({ id: uuid, subtaskId: uuid });
export const slugParams = z.object({ slug: z.string().regex(SLUG_RE) });

/** `?room_id=` for the seating GET/DELETE routes. */
export const roomIdQuery = z
  .string({ error: ROOM_ID_REQUIRED_ERROR })
  .min(1, { error: ROOM_ID_REQUIRED_ERROR })
  .regex(UUID_RE, { error: INVALID_ID_ERROR });
