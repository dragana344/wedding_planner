// Shared wrapper for App Router API route handlers. It owns the steps every
// route used to hand-copy:
//
//   1. resolve the caller (for couple routes: the `x-couple-event-id` header
//      that proxy.ts injects after validating the session cookie),
//   2. validate the dynamic params and parse + validate the JSON body
//      against the route's schemas (SEC-004, lib/api/schemas.ts),
//   3. turn a thrown error into the route's `{ error }` JSON response.
//
// Behaviour is deliberately identical to the pre-wrapper routes (same bodies,
// messages and status codes). This is the single seam later work plugs into:
// error sanitising (SEC-003), input validation (SEC-004) and logging (OBS-002).

import { NextRequest, NextResponse } from "next/server";
import type { ZodType } from "zod";
import { INVALID_ID_ERROR, INVALID_INPUT_ERROR, parseInput } from "@/lib/api/schemas";
import { LOCKED_MESSAGE, type FeatureKey } from "@/lib/entitlements/features";
import { COUPLE_ACCESS_PHASE_HEADER, COUPLE_VENUE_READ_ONLY_HEADER, EVENT_DATA_ERASED_MESSAGE, READ_ONLY_MESSAGE, VENUE_READ_ONLY_COUPLE_MESSAGE } from "@/lib/couple/access";
import { isGatedVenueWrite } from "@/lib/venue/restriction";
import { SEATING_SELF_EDIT_DISABLED_NOTICE } from "@/lib/seating/self-edit";
import { REQUEST_ID_HEADER, errorFields, log } from "@/lib/log";

export const COUPLE_EVENT_HEADER = "x-couple-event-id";
export const NOT_AUTHENTICATED_ERROR = "Не сте најавени";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Parsed JSON request body when a route declares no `body` schema. Every
 * route in app/api declares one (SEC-004); this stays as the untyped default
 * for the wrapper's generic signature.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JsonBody = any;

/**
 * Next.js passes dynamic route segments as the handler's second argument; since
 * Next 15 they arrive as a Promise. A plain object is accepted too (tests).
 */
export type RouteContext<P> = { params: Promise<P> | P };

export type RouteHandler<P> = (request: NextRequest, context: RouteContext<P>) => Promise<Response>;

export type HandlerOptions<B = JsonBody, P = unknown> = {
  /**
   * Message used when a thrown value is not an `Error`. When set, any error
   * thrown by the handler (including a failed body parse under `parseJson`)
   * becomes `{ error: err.message | fallbackError }` with status 400.
   * When omitted, errors are not caught and propagate to Next.js.
   */
  fallbackError?: string;
  /**
   * Parse the body with `request.json()` inside the error boundary, so an
   * invalid body is reported through `fallbackError` handling.
   */
  parseJson?: boolean;
  /**
   * Parse the body with `request.json()` before running the handler, outside
   * the error boundary; an invalid body returns `{ error: invalidJsonError }`
   * with status 400. Takes precedence over `parseJson`.
   */
  invalidJsonError?: string;
  /**
   * Schema for the parsed JSON body (implies `parseJson` when neither parse
   * option is set). A body that fails it gets `{ error }` with status 400 and
   * the handler never runs; the handler receives the parsed value, which
   * carries only the schema's whitelisted keys.
   */
  body?: ZodType<B>;
  /** Message for a body that fails `body` (default "Неважечки податоци."). */
  invalidBodyError?: string;
  /**
   * Schema for the dynamic route params, checked before the body is read.
   * A mismatch gets `{ error }` with status 400.
   */
  params?: ZodType<P>;
  /** Message for params that fail `params` (default "Неважечки идентификатор."). */
  invalidParamsError?: string;
  /**
   * Plan entitlement for this route (admin spec §4.4). POST/PUT/PATCH answer
   * 403 when the event lacks it; GET and DELETE always pass (existing data
   * stays readable and removable). "seating" also refuses every write,
   * DELETE included, where the couple may not edit the plan themselves (a
   * mini-event, or self-editing switched off; lib/seating/couple-edit.ts).
   */
  feature?: FeatureKey;
  /**
   * Couple routes only: keep accepting this write in the read-only
   * "memories" period after the event (group A task 2), and while the
   * venue is read-only (group E decision 4). Without it,
   * POST/PUT/PATCH/DELETE answer 403 READ_ONLY_MESSAGE once the event is
   * over. Reserved for support tickets and moderating guests' photos and
   * greetings — nothing that edits the couple's own planning data.
   */
  allowAfterEvent?: boolean;
  /**
   * /api/venue routes only: a write a read-only venue (group E decision 4)
   * may still send, decided from the validated body — for a POST that only
   * prepares something for viewing (e.g. seating's {op: "initialize"}).
   */
  readOnlyAllowed?: (body: B) => boolean;
};

export type PublicHandlerContext<P, B = JsonBody> = {
  request: NextRequest;
  params: P;
  /** Parsed (and, with a `body` schema, validated) body; else undefined. */
  body: B;
};

export type CoupleEventHandlerContext<P, B = JsonBody> = PublicHandlerContext<P, B> & {
  eventId: string;
};

/**
 * Entitlement and limit refusals raised by our database triggers (migration
 * 0049) use SQLSTATE P0001 — the plpgsql default for a bare `raise
 * exception`, which several OTHER functions predating this feature also use
 * for internal-only text (e.g. the couple-credentials authorization checks
 * in 0013/0034/0045, or "audit_log is append-only" in 0042). Those must
 * never reach a response, so P0001 is only treated as user-facing when the
 * message is one of ours: the locked-feature message, matched exactly
 * against the same constant the trigger's SQL literal was written from
 * (`lib/entitlements/features.ts`), or a limit refusal, matched by the
 * prefix common to all three (only the number and noun after it vary).
 * Also passed through: the refusal to reopen an event whose personal data is
 * erased (0232, `EVENT_DATA_ERASED_MESSAGE` in lib/couple/access.ts).
 */
const ENTITLEMENT_LIMIT_MESSAGE_PREFIX = "Достигнат е лимитот од ";

/** The route's standard error response: `{ error }` with status 400. */
/**
 * Messages our own code throws on purpose (`throw new Error("...")`) are meant
 * for the user. Everything else — PostgREST, Storage and Auth errors (all
 * Error subclasses), TypeErrors, anything carrying a `code` — can reveal table,
 * column or constraint names, so the route's fallback message is shown
 * instead and the original is logged (SEC-003). The one exception is our own
 * entitlement triggers' P0001 (see ENTITLEMENT_MESSAGE_PREFIXES above).
 */
export function isUserFacingError(err: unknown): err is Error {
  if (err instanceof Error && err.constructor === Error && !("code" in err)) return true;
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { code?: unknown }).code;
  const message = (err as { message?: unknown }).message;
  if (code !== "P0001" || typeof message !== "string") return false;
  return message === LOCKED_MESSAGE || message === EVENT_DATA_ERASED_MESSAGE || message.startsWith(ENTITLEMENT_LIMIT_MESSAGE_PREFIX);
}

/** The route's standard error response: `{ error }` with status 400. */
export function errorResponse(err: unknown, fallbackError: string, request?: Request): NextResponse {
  if (!isUserFacingError(err)) {
    log("error", "api_error", {
      request_id: request?.headers.get(REQUEST_ID_HEADER) ?? undefined,
      route: request ? routeLabel(request) : undefined,
      ...errorFields(err),
    });
  }
  return NextResponse.json({ error: isUserFacingError(err) ? err.message : fallbackError }, { status: 400 });
}

/**
 * The request path with ids, invitation slugs and album tokens replaced, so
 * logs never hold a slug or a token (they are the guest's credential) and
 * group by route.
 */
export function routeLabel(request: Request): string {
  return new URL(request.url).pathname
    .replace(/\/invite\/[^/]+/, "/invite/:slug")
    .replace(/\/e\/[^/]+/, "/e/:token")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id");
}

/**
 * One structured line per API request (OBS-002). Unhandled errors are logged
 * and rethrown so Next.js still answers 500 exactly as before.
 */
export async function withRequestLog<T extends Response>(request: Request, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  const fields = { request_id: request.headers.get(REQUEST_ID_HEADER) ?? undefined, method: request.method, route: routeLabel(request) };
  try {
    const response = await run();
    log(response.status >= 500 ? "error" : "info", "api_request", { ...fields, status: response.status, duration_ms: Date.now() - started });
    return response;
  } catch (err) {
    log("error", "api_request", { ...fields, status: 500, duration_ms: Date.now() - started, ...errorFields(err) });
    throw err;
  }
}

function invalid(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

async function run<P, B>(
  request: NextRequest,
  rawParams: P,
  options: HandlerOptions<B, P>,
  handler: (request: NextRequest, params: P, body: B) => Promise<Response>,
): Promise<Response> {
  const { fallbackError, invalidJsonError, body: bodySchema, params: paramsSchema } = options;
  const parseJson = options.parseJson ?? (bodySchema !== undefined && invalidJsonError === undefined);

  let params = rawParams;
  if (paramsSchema) {
    const parsed = parseInput(paramsSchema, rawParams, options.invalidParamsError ?? INVALID_ID_ERROR);
    if (!parsed.success) return invalid(parsed.error);
    params = parsed.data;
  }

  let body: JsonBody = undefined;
  if (invalidJsonError !== undefined) {
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: invalidJsonError }, { status: 400 });
    }
  }

  const execute = async () => {
    if (parseJson && invalidJsonError === undefined) body = await request.json();
    if (bodySchema) {
      const parsed = parseInput(bodySchema, body, options.invalidBodyError ?? INVALID_INPUT_ERROR);
      if (!parsed.success) return invalid(parsed.error);
      body = parsed.data;
    }
    // Decision 4: a read-only venue's changes are refused before any /api/venue
    // route runs (after input validation, so cheap rejections stay cheap).
    // Dynamic import: only venue writes need the server Supabase client.
    if (isGatedVenueWrite(new URL(request.url).pathname, request.method) && !options.readOnlyAllowed?.(body as B)) {
      const { venueReadOnlyRefusal } = await import("@/lib/venue/restriction-gate");
      const refusal = await venueReadOnlyRefusal(request);
      if (refusal) return refusal;
    }
    return handler(request, params, body);
  };

  if (fallbackError === undefined) return execute();
  try {
    return await execute();
  } catch (err) {
    return errorResponse(err, fallbackError, request);
  }
}

/**
 * Wraps a route that needs no caller identity (public endpoints).
 */
export function withPublic<P = Record<string, never>, B = JsonBody>(
  handler: (ctx: PublicHandlerContext<P, B>) => Promise<Response>,
  options: HandlerOptions<B, P> = {},
): RouteHandler<P> {
  return (request, context) =>
    withRequestLog(request, async () =>
      run(request, await context?.params, options, (req, params, body) => handler({ request: req, params, body })),
    );
}

/**
 * Wraps a couple-dashboard route. Returns `{ error: "Не сте најавени" }` with
 * status 401 when the middleware did not attach an event id; otherwise hands
 * the handler the event id, route params and (optionally) the parsed body.
 */
export function withCoupleEvent<P = Record<string, never>, B = JsonBody>(
  handler: (ctx: CoupleEventHandlerContext<P, B>) => Promise<Response>,
  options: HandlerOptions<B, P> = {},
): RouteHandler<P> {
  return (request, context) =>
    withRequestLog(request, async () => {
      const eventId = request.headers.get(COUPLE_EVENT_HEADER);
      if (!eventId) return NextResponse.json({ error: NOT_AUTHENTICATED_ERROR }, { status: 401 });
      // The phase comes from proxy.ts (validated session, browser copy
      // stripped), so no extra query. No header — tests calling the route
      // directly — means "active", like a request without a session side.
      if (
        request.headers.get(COUPLE_ACCESS_PHASE_HEADER) === "memories" &&
        WRITE_METHODS.has(request.method) &&
        !options.allowAfterEvent
      ) {
        return NextResponse.json({ error: READ_ONLY_MESSAGE }, { status: 403 });
      }
      // Decision 4: the venue is read-only, so its couples' panel is too
      // (same exceptions as the memories period). Also set by proxy.ts.
      if (request.headers.get(COUPLE_VENUE_READ_ONLY_HEADER) === "1" && WRITE_METHODS.has(request.method) && !options.allowAfterEvent) {
        return NextResponse.json({ error: VENUE_READ_ONLY_COUPLE_MESSAGE }, { status: 403 });
      }
      return run(request, await context?.params, options, async (req, params, body) => {
        // Checked after params/body validation (above, inside `run`) so a
        // request that fails plain input validation never reaches the
        // feature check's DB round-trip — cheap, synchronous rejections stay
        // cheap. Dynamic import keeps this module importable from unit tests
        // without the service-role client (it is only reached for routes
        // that opt into a `feature` gate).
        if (options.feature && ["POST", "PUT", "PATCH"].includes(req.method)) {
          const { eventHasFeature } = await import("@/lib/entitlements/server");
          if (!(await eventHasFeature(eventId, options.feature))) {
            return NextResponse.json({ error: LOCKED_MESSAGE }, { status: 403 });
          }
        }
        if (options.feature === "seating" && WRITE_METHODS.has(req.method)) {
          const { coupleCanEditSeating } = await import("@/lib/seating/couple-edit");
          if (!(await coupleCanEditSeating(eventId))) {
            return NextResponse.json({ error: SEATING_SELF_EDIT_DISABLED_NOTICE }, { status: 403 });
          }
        }
        return handler({ request: req, params, body, eventId });
      });
    });
}
