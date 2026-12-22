import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "@/lib/sentry-scrub";

// OBS-001: browser error reporting. No-op without NEXT_PUBLIC_SENTRY_DSN.
// Without BrowserSession, which reports every opened page: a guest's phone
// contacts Sentry only when something breaks.
if (sentryOptions.enabled) {
  Sentry.init({ ...sentryOptions, integrations: (defaults) => defaults.filter(({ name }) => name !== "BrowserSession") });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
