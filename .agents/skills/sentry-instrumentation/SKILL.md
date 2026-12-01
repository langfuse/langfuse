---
name: sentry-instrumentation
description: Use when adding or changing error handling or capture in `web/**`, triaging Sentry noise, or changing Sentry settings; decides whether and how errors report to Sentry.
---

# Sentry instrumentation

A Sentry event is a promise that a human should act. If nobody would act, do not
send it. If you send it, make it legible (a real `Error` with a stack) and
routable (an `area` tag and a static message). Sentry is browser-only here:
`web/instrumentation-client.ts` is the only `Sentry.init`, and the worker and
web server have no Sentry SDK, so backend signal lives in server-side
observability.

## Decide capture for every error path

When adding or changing an error path in `web/**`, pick one outcome and state it
in one line in the plan or PR:

| The failure is                                                                                                    | Do                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| An expected user-facing state: missing or forbidden resource, expired session, invalid input, malformed user URL | Render the UX. No capture; `expected: true` leaves only a breadcrumb.               |
| Transport, offline, or infra: failed fetch, 5xx on a poll, a load-balancer blip                                  | Degrade the UI. The server owns the signal; one blip becomes thousands of events.   |
| Our code failed: broken invariant, parse throw, worker failed to load                                            | `reportError` a real `Error` with an `area`.                                        |

## The Langfuse pattern

- Report through `reportError(error, { area, expected?, extra?, tags?, fingerprint? })`
  in `web/src/utils/reportError.ts`. It coerces non-Errors into legible
  `Error`s, tags `area`, and logs a companion `console.warn`. Direct
  `@sentry/nextjs` capture imports fail lint. Thin wrappers:
  `reportWorkerLoadError` for every Worker `onerror` (reads the `ErrorEvent`
  fields instead of stringifying it), `reportParserWorkerError` over it, and
  the legacy `captureUnknownError` for existing call sites.
- `console.error` is a capture API: `captureConsoleIntegration({ levels: ["error"] })`
  turns each call into an event, and an object logs as `[object Object]`. Use
  `console.warn` for non-actionable logs.
- Keep the message static and put ids in `extra`; an interpolated message
  shatters grouping and can leak user data. `fingerprint` values must be
  bounded and static.
- Classify tRPC errors in `handleTrpcError` (`web/src/utils/api.ts`), the seam
  every query and mutation error passes, not per call site.
- Suppression filters are named predicates in `web/src/utils/sentryFilters.ts`
  called from `beforeSend`; never an inline check.

## Rules

1. **Root-cause the emission before adding a filter.** For example, user-content
   URLs rendered through Next.js `<Link>` trip the router's href validation even
   after `getSafeLinkUrl` (a malformed but parseable URL passes it); render them
   as a native `<a>`.
2. **Every suppression rule follows the protocol** in the reference (narrow
   signature, reads the right event field, written rationale, negative
   fixture), and the PR answers "does this hide a real error?".
3. **No user content in a message, `extra`, breadcrumb, or tag**: prompt or trace
   text, tokens, share-link secrets, user or session ids. Error events are
   unmasked in every region, HIPAA included. Never weaken the replay mask. See
   the reference for the boundary and the reviewer checklist.
4. **Verify where the error fires.** Router and console validations run only in
   the real client runtime, not jsdom. Reproduce in a browser against the
   running app (Playwright), compare before and after, and confirm the event is
   gone; unit tests lock the contract.

## Reference

[`references/sentry-capture-contract.md`](references/sentry-capture-contract.md):
the PII/HIPAA boundary, the suppression-rule protocol, and known noise families.
Read it before writing a filter, touching `instrumentation-client.ts` or replay
config, or triaging a family.
