import {
  hasAgentIdentityInUrl,
  sanitizeAgentsTelemetryPayload,
} from "@/src/features/posthog-analytics/agentsTelemetryPrivacy";
import { stopReplayForAgentNavigation } from "@/src/utils/sentryAgentPrivacy";
import * as Sentry from "@sentry/nextjs";
import {
  isDenylistedNoiseEvent,
  isKitesurfInternalEvent,
  isNoisyHttpClientGatewayEvent,
  isNoisyHttpClientPollEvent,
  isPosthogRecorderInternalEvent,
  isReactDevtoolsInternalEvent,
  isStaleChunkLoadErrorEvent,
  isStaleChunkParseErrorEvent,
  scrubEmailFromSpanAttributes,
  scrubUserEmailFromEvent,
  STALE_CHUNK_LOAD_FINGERPRINT,
  STALE_CHUNK_PARSE_FINGERPRINT,
} from "@/src/utils/sentryFilters";
import { applyCachedV4BetaEnabledSentryTag } from "@/src/utils/sentryV4BetaTag";

const sensitiveFieldNames = [
  "forwarded",
  "-ip",
  "remote-",
  "via",
  "-user",
  "email",
];

const tracesSampleRate = Number(
  process.env.NEXT_PUBLIC_LANGFUSE_TRACING_SAMPLE_RATE ?? 0,
);

// Isolation-scope tags are copied onto the pageload transaction at start.
// Session hydrate (and the v4 flag) arrives after that, so apply the last-known
// cache before init. Missing cache leaves the tag unset rather than guessing false.
applyCachedV4BetaEnabledSentryTag();

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
  release: process.env.NEXT_PUBLIC_BUILD_ID,

  // Automatic collection excludes user information, request bodies and model content.
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: {
      request: false,
      response: false,
    },
    httpBodies: [],
    urlQueryParams: { deny: sensitiveFieldNames },
    genAI: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
  },
  // Noise filters classify message events using their supplied frames.
  attachStacktrace: false,
  // Pageload and navigation transactions carry the cached scope tags.
  traceLifecycle: "static",

  beforeSend(event) {
    // Drop React DevTools' internal probes against React's private fiber
    // properties - benign, DevTools-only noise. See isReactDevtoolsInternalEvent
    // for the rationale.
    if (isReactDevtoolsInternalEvent(event)) {
      return null;
    }

    // Drop expected/poll 5xx noise from httpClientIntegration. It flags every
    // 5xx fetch/XHR as an unhandled "HTTP Client Error"; the NextAuth session
    // poll (/api/auth/session, every 5 min + on window focus) dominates this and
    // creates huge false-positive issues. Only the known poll/health endpoints
    // are dropped here — application 5xx on real API/tRPC endpoints are kept.
    if (isNoisyHttpClientPollEvent(event)) {
      return null;
    }

    // Drop httpClient 502/503/504 and Cloudflare origin-error 520–530
    // (ALB/nginx/Cloudflare could not reach the app). The tRPC seam already
    // breadcrumbs the matching HTML-body parse failure; this removes the
    // duplicate unhandled HTTP Client Error. HTTP 500 on tRPC/public API is
    // kept. See isNoisyHttpClientGatewayEvent.
    if (isNoisyHttpClientGatewayEvent(event)) {
      return null;
    }

    // Drop known-benign client-side noise: browser/transport failures (offline,
    // flaky network, CORS, proxy/infra HTML error pages), transient
    // framework/vendor poll logs (NextAuth CLIENT_FETCH_ERROR, PostHog notices),
    // and expected browser artifacts (clipboard permission denials, intentional
    // request cancellations). Each signature is narrow and cannot represent a
    // real Langfuse app bug; real errors that merely quote a phrase still flow
    // to Sentry. See isDenylistedNoiseEvent for the per-rule rationale.
    if (isDenylistedNoiseEvent(event)) {
      return null;
    }

    // Drop errors thrown wholly inside PostHog's session-replay recorder
    // script (rrweb DOM serialization failing on exotic page content). No app
    // frame is ever present in these stacks; anything touching our code is
    // kept. See isPosthogRecorderInternalEvent for the rationale.
    if (isPosthogRecorderInternalEvent(event)) {
      return null;
    }

    // Drop Kitesurf (Cursor / Cloudflare agent-browser) internals: `[kitesurf]`
    // console wraps with no app chunk, and stacks wholly in `__ks_*` /
    // `dom-shim.js`. Same-origin injectors miss `denyUrls`. See
    // isKitesurfInternalEvent.
    if (isKitesurfInternalEvent(event)) {
      return null;
    }

    // Stale-deploy / truncated chunk parse errors: collapse into ONE issue
    // instead of one per content-hashed chunk filename. Deliberately grouped,
    // NOT dropped — a deploy that ships a genuinely unparsable chunk still
    // surfaces as a spike on the single grouped issue. See
    // isStaleChunkParseErrorEvent for the rationale.
    if (isStaleChunkParseErrorEvent(event)) {
      event.fingerprint = [STALE_CHUNK_PARSE_FINGERPRINT];
    }

    // Stale-deploy / CDN chunk LOAD failures (script.onerror, dynamic
    // import()): collapse into ONE issue instead of one per content-hashed
    // filename. Grouped, not dropped — same posture as parse errors. See
    // isStaleChunkLoadErrorEvent.
    if (isStaleChunkLoadErrorEvent(event)) {
      event.fingerprint = [STALE_CHUNK_LOAD_FINGERPRINT];
    }

    scrubUserEmailFromEvent(event);
    return sanitizeAgentsTelemetryPayload(event);
  },

  // Pageload/navigation use traceLifecycle: "static", so wrap for SpanJSON.data.
  // Scope user email is not set (see _app setUser); this still strips any
  // email-named span attributes before they leave the browser.
  beforeBreadcrumb: (breadcrumb) => sanitizeAgentsTelemetryPayload(breadcrumb),
  beforeSendSpan: Sentry.withStaticSpan((span) => {
    scrubEmailFromSpanAttributes(span.data);
    return sanitizeAgentsTelemetryPayload(span);
  }),

  integrations: [
    // Event processors also cover static transactions and replay metadata.
    {
      name: "AgentIdentityPrivacy",
      processEvent: sanitizeAgentsTelemetryPayload,
    },
    ...(process.env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION === "HIPAA" ||
    (typeof window !== "undefined" &&
      hasAgentIdentityInUrl(window.location?.href ?? ""))
      ? []
      : [
          Sentry.replayIntegration({
            maskAllText: true,
            maskAllInputs: true,
            blockAllMedia: true,
            block: [".ph-no-capture"],
            beforeAddRecordingEvent: (event) =>
              sanitizeAgentsTelemetryPayload(event),
          }),
        ]),
    Sentry.browserTracingIntegration(),
    Sentry.httpClientIntegration(),
    // Sentry.debugIntegration(),
    Sentry.captureConsoleIntegration({
      levels: ["error"],
    }),
    Sentry.browserProfilingIntegration(),
  ],

  tracesSampleRate,
  replaysSessionSampleRate: tracesSampleRate,
  replaysOnErrorSampleRate: 1,
  debug: false,

  // Profile half of browser sessions while a sampled trace is active.
  profileSessionSampleRate: 0.5,
  profileLifecycle: "trace",

  // Filter out browser extension errors
  // see: https://docs.sentry.io/platforms/javascript/configuration/filtering/#using-allowurls-and-denyurls
  // Stackless console captures of the same origins (Chrome `import()` of an
  // extension module) are dropped by isDenylistedNoiseEvent instead — denyUrls
  // only matches stack-frame filenames.
  denyUrls: [
    // Chrome extensions
    /chrome-extension:\/\//i,
    // Firefox extensions
    /moz-extension:\/\//i,
    // Safari extensions
    /safari-extension:\/\//i,
    // Edge extensions
    /ms-browser-extension:\/\//i,
    // Generic browser extension patterns
    /app:\/\/\/scripts\//i,
  ],

  // Note: if you want to override the automatic release value, do not set a
  // `release` value here - use the environment variable `SENTRY_RELEASE`, so
  // that it will also get attached to your source maps
});

// Export router transition start hook for navigation instrumentation
export const onRouterTransitionStart: typeof Sentry.captureRouterTransitionStart =
  (...args) => {
    stopReplayForAgentNavigation(args[0]);
    return Sentry.captureRouterTransitionStart(...args);
  };
