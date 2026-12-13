// lib/api/schemas/messages.ts
//
// Shared 400 messages: the defaults a route answers with when its body or id is invalid.
// Part of the request schemas behind "@/lib/api/schemas" (SEC-004); see the header there.

// ---------------------------------------------------------------------------
// Messages

/** Default 400 message for a couple route whose body fails validation. */
export const INVALID_INPUT_ERROR = "Неважечки податоци.";
/** Default 400 message for a couple route whose `[id]` param is not a UUID. */
export const INVALID_ID_ERROR = "Неважечки идентификатор.";
export const INVALID_JSON_ERROR = "Неважечко JSON тело";
export const ROOM_ID_REQUIRED_ERROR = "room_id е задолжителен.";
