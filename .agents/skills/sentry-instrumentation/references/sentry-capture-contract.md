# Sentry capture contract

## PII and the HIPAA boundary

All cloud regions, HIPAA included, report to one US Sentry org. Two mechanisms
keep user content out, on different channels:

1. **Session Replay:** `replayIntegration({ maskAllText, maskAllInputs, blockAllMedia })`
   in `web/instrumentation-client.ts` masks every replay in every deployment.
   `web/src/__tests__/instrumentation-client-replay-mask.clienttest.ts` guards
   it against the real module; a diff that trips the guard is a compliance
   change, not a broken test.
2. **Error events:** message, breadcrumbs, `extra`, and tags are never masked,
   and `reportError` does not scrub `extra`. Capture discipline is the only
   boundary. `sendDefaultPii` stays unset so the SDK attaches no cookies,
   headers, bodies, or user IP.

Reviewer checklist for any diff touching `instrumentation-client.ts` or replay
config:

- The three mask options stay `true`; no unmask or unblock selectors or other
  weakening options.
- `sendDefaultPii` stays unset (the guard test does not assert it); no
  integration starts attaching bodies, headers, or cookies.
- Edits to the guard test itself (skipped cases, loosened assertions, region
  list) are reviewed as compliance changes.

## Suppression rule protocol

Every `beforeSend` rule:

1. Is a named predicate in `web/src/utils/sentryFilters.ts`.
2. Keys on an unambiguous signature: the Sentry-set `mechanism.type`, a
   whole-message match, or a `startsWith` prefix, never a loose `includes`.
3. Reads the right field. Exception events carry text on
   `event.exception.values[0].value`; message events (console captures,
   `[next-auth]` logs, `Invalid href …`) carry it on `event.message` or
   `event.logentry.message`. Coalesce all three, or the rule silently never
   fires on message events.
4. Has a comment saying why the signature cannot be an actionable error and
   where the real signal lives.
5. Has a negative fixture in `sentryFilters.clienttest.ts`: a real 5xx, unknown
   code, or thrown `Error` returns `false`.

## Known noise families

- **Expected tRPC codes** (missing or forbidden resource, expired session) and
  non-JSON tRPC responses: breadcrumbs in `handleTrpcError`; everything else is
  reported with `trpc.code` / `trpc.path` tags.
- **Transport and next-auth** (`Failed to fetch`, `[next-auth] CLIENT_FETCH_ERROR`,
  poll and gateway 5xx): `isNoisyHttpClientPollEvent`,
  `isNoisyHttpClientGatewayEvent`, `isDenylistedNoiseEvent`.
- **Opaque non-Error captures** (`[object Object]`, `[object ErrorEvent]`):
  report a real `Error` through `reportError` or the worker helpers.
- **User-content href validation** (`Invalid href … passed to next/router`):
  a native `<a>` at the source.
- **Third-party internals**: `denyUrls` for extension origins; stackless or
  same-origin noise needs a whole-message predicate (Chrome `chrome.runtime`
  port errors in `isDenylistedNoiseEvent`, `isReactDevtoolsInternalEvent`,
  `isPosthogRecorderInternalEvent`, `isKitesurfInternalEvent`).
- **Stale deploys** (chunk load and parse errors after a release):
  `isStaleChunkLoadErrorEvent`, `isStaleChunkParseErrorEvent`.
- **Perf detectors and crawlers** (N+1, HTTP overhead): Sentry project
  settings, not code.
