import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants.js";
import { assertRequiredEnv } from "./lib/required-env.mjs";

const isDev = process.env.NODE_ENV !== "production";

// The Supabase project the browser talks to (REST, auth, storage images and
// realtime). Read at build time, same as the NEXT_PUBLIC_ vars themselves.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabaseOrigin = supabaseUrl ? new URL(supabaseUrl).origin : "";
const supabaseWs = supabaseOrigin.replace(/^http/, "ws");

// The guests' album files in Cloudflare R2 (lib/media/r2.ts): phones upload
// there directly and the album shows them from there.
const r2MediaOrigin = process.env.R2_MEDIA_ENDPOINT ? new URL(process.env.R2_MEDIA_ENDPOINT).origin : "";

// Browser error reports go straight to Sentry's ingest host (OBS-001).
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const sentryOrigin = sentryDsn ? new URL(sentryDsn).origin : "";

// Content-Security-Policy (SEC-001). script-src needs 'unsafe-inline' because
// Next.js emits inline bootstrap scripts and we don't run a nonce
// middleware (the Next.js 16 upgrade, SEC-024, did not change that; revisit
// with nonces). style-src needs it for the inline style={{}} attributes used
// across the panels. Dev adds 'unsafe-eval' for React Fast Refresh.
export const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabaseOrigin} ${r2MediaOrigin}`.replace(/\s+/g, " ").trim(),
  `media-src 'self' blob: ${supabaseOrigin} ${r2MediaOrigin}`.replace(/\s+/g, " ").trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${supabaseOrigin} ${supabaseWs} ${r2MediaOrigin} ${sentryOrigin}`.replace(/\s+/g, " ").trim(),
  "frame-ancestors 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

export const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  // Enforced: e2e/csp-pages.spec.ts visits every venue, couple and public
  // page and fails on any violation (SEC-001).
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
];

// Guests record a video greeting on their invitation (components/invite/
// InvitationGreeting.tsx), so only /invite may ask for the camera and the
// microphone. Listed after the general rule: the last matching value wins.
export const invitePermissionsPolicy = {
  key: "Permissions-Policy",
  value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()",
};

// Private areas stay out of search engines (COMP-004); the marketing page at
// "/" stays indexable. robots.txt (app/robots.ts) says the same.
export const noindexPaths = ["/venue", "/venue/:path*", "/couple", "/couple/:path*", "/invite/:path*", "/e/:path*", "/admin", "/admin/:path*", "/api/:path*"];
const noindexHeader = { key: "X-Robots-Tag", value: "noindex, nofollow" };

/** @type {import('next').NextConfig} */
export const nextConfig = {
  poweredByHeader: false,
  // Which R2 address this build's Content-Security-Policy allows (lib/media/r2.ts).
  env: { R2_MEDIA_ORIGIN: r2MediaOrigin },
  // The wedding book reads its embedded fonts from disk at runtime (group A
  // task 7); the file tracer cannot see a path built with path.join.
  outputFileTracingIncludes: {
    "/api/couple/download/book": ["./assets/fonts/*.ttf"],
    "/api/venue/events/*/kitchen-tables/pdf":["./assets/fonts/*.ttf"],
  },
  // PERF-001: pages may use next/image for photos served from Supabase Storage.
  images: supabaseOrigin
    ? {
        remotePatterns: [
          {
            protocol: /** @type {"https" | "http"} */ (new URL(supabaseOrigin).protocol.replace(":", "")),
            hostname: new URL(supabaseOrigin).hostname,
            port: new URL(supabaseOrigin).port,
            pathname: "/storage/v1/object/public/**",
          },
        ],
      }
    : undefined,
  experimental: {
    // Next.js's client-side Router Cache keeps a snapshot of every visited
    // dynamic page for up to 30s by default, independent of each page's own
    // `export const dynamic = "force-dynamic"` (which only controls the
    // server-side render, not whether the client reuses an old copy). That
    // gap has already caused stale-data bugs on individual pages — the venue
    // dashboard, the room floor-plan editor, and the couple's invitation page
    // (which could show an empty form again right after generating a link,
    // just from navigating away and back). Setting dynamic staleTime to 0
    // closes this whole bug class app-wide instead of chasing it page by
    // page.
    staleTimes: {
      dynamic: 0,
    },
    // Server Actions default to a 1 MB request body, which a phone photo or
    // a scanned PDF easily exceeds (vendor-partner photo uploads and, since
    // 0153, admin-task attachments both send the file straight through a
    // Server Action, not a signed Storage URL). Vercel refuses bodies over
    // 4.5 MB whatever is set here, so both forms stop at 4 MB of files
    // (lib/vendor-partners/photo-limits.ts, lib/admin/attachment-limits.ts).
    serverActions: {
      bodySizeLimit: "4.5mb",
    },
  },
  // The site has one address: a search engine would count www as a second
  // site with the same pages (docs/production/DOMAIN.md).
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.kadesi.mk" }],
        destination: "https://kadesi.mk/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/invite/:path*", headers: [invitePermissionsPolicy] },
      ...noindexPaths.map((source) => ({ source, headers: [noindexHeader] })),
    ];
  },
};

// Fail the build, or the server boot, with the missing variable's name
// (REL-002) rather than at the first request that needs it.
const VALIDATED_PHASES = new Set([PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER, PHASE_DEVELOPMENT_SERVER]);

function config(phase) {
  if (VALIDATED_PHASES.has(phase)) assertRequiredEnv();
  return nextConfig;
}

// OBS-001: with a DSN, Sentry wraps the build to name the release and upload
// source maps (deleted from the output afterwards, so they are never served).
// Without one, the build is untouched.
export default process.env.NEXT_PUBLIC_SENTRY_DSN
  ? (await import("@sentry/nextjs/config")).withSentryConfig(config, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      // "||": outside Vercel's own builds the second one is there but empty.
      release: { name: process.env.RELEASE_SHA || process.env.VERCEL_GIT_COMMIT_SHA || undefined },
      sourcemaps: { deleteSourcemapsAfterUpload: true },
      silent: !process.env.CI,
    })
  : config;
