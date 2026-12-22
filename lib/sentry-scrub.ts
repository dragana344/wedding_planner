import type * as Sentry from "@sentry/nextjs";
import type { ErrorEvent } from "@sentry/nextjs";
import { redact } from "@/lib/log";

// OBS-001: nothing personal leaves for Sentry. No request bodies, cookies,
// headers or query strings, no user identity, and any extra/context field
// whose name suggests personal data is redacted with the same rules as the
// server logs. Invitation slugs and album tokens are credentials, so they are
// hidden in every address, wherever it sits.

// Not Next's own "[slug]" and "[token]": those are names of files in a stack.
const SLUG = /\/invite\/(?!\[)[^/?#\s]+/g;
const ALBUM_TOKEN = /\/e\/(?!\[)[^/?#\s]+/g;

// A click is recorded as the pressed element with its label, title and name,
// and ours say who it is about: button.cg-del[aria-label="Избриши Ана Петровска"].
const ELEMENT_ATTRIBUTE = /="[\s\S]*?"\]/g;

function scrubText(text: string): string {
  return text.replace(/\?[^\s#]*/g, "").replace(SLUG, "/invite/:slug").replace(ALBUM_TOKEN, "/e/:token");
}

/** Every string inside: an address can be in an error's message, its stack or Next's request_path. */
function scrubStrings<T>(value: T): T {
  if (typeof value === "string") return scrubText(value) as T;
  if (Array.isArray(value)) return value.map(scrubStrings) as T;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubStrings(v)])) as T;
}

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) event.request = scrubStrings({ method: event.request.method, url: event.request.url });
  delete event.user;
  if (event.extra) event.extra = scrubStrings(redact(event.extra)) as ErrorEvent["extra"];
  if (event.contexts) event.contexts = scrubStrings(redact(event.contexts)) as ErrorEvent["contexts"];
  if (event.transaction) event.transaction = scrubText(event.transaction);
  if (event.message) event.message = scrubText(event.message);
  if (event.exception) event.exception = scrubStrings(event.exception);
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) =>
      scrubStrings({
        ...b,
        message: b.category?.startsWith("ui.") ? b.message?.replace(ELEMENT_ATTRIBUTE, "]") : b.message,
        data: b.data ? (redact(b.data) as typeof b.data) : b.data,
      }),
    );
  }
  return event;
}

export const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  // The SDK collects all of this unless told not to (since version 11), and
  // userInfo also has Sentry store the IP address a report came from.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
  },
  // No tracesSampleRate: even 0 starts the tracing, and each visitor's browser
  // then reports to Sentry how much it left out.
  beforeSend: scrubEvent,
  // "satisfies" so that an option a new version drops fails the type check.
} satisfies Parameters<typeof Sentry.init>[0];
