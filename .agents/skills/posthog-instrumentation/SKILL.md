---
name: posthog-instrumentation
description: |
  Use when adding a meaningful user action or feature in `web/**`, touching
  PostHog capture or session replay code, or answering product-usage questions.
---

# PostHog instrumentation

Every event answers a named product question ("how do people filter?", "v3 vs
v4?") and captures shape and metadata, never raw values. If you cannot name the
question, do not add the event. If a property could contain user content, that
is a bug.

## When to instrument

When adding a user action to `web/**`, decide explicitly whether it emits an
event; never skip the question silently.

- Meaningful: a new feature surface, a funnel step (open, configure, submit),
  an adoption signal the team would act on, a mode or view switch that segments
  behavior.
- Not meaningful: styling, refactors, hover states, programmatic state changes,
  anything autocapture-grade. Capture the critical path; event bloat is an
  anti-pattern.
- If meaningful, write a one-line tracking plan (question, event, props, key
  dimension) in the plan or PR description. If deliberately not instrumenting,
  say so in one sentence.

## The Langfuse pattern

- Components call `capture(eventName, props?)` from
  `usePostHogClientCapture()` (`web/src/features/posthog-analytics/usePostHogClientCapture.ts`)
  and never touch `posthog`. Direct `posthog-js` use is limited to app-shell and
  session code (`_app.tsx`, `features/events/actions/setReadPath.ts`,
  `features/auth/lib/signOut.ts`).
- Names are `resource:action` with a snake_case action, added to the `events`
  registry in that file or they do not typecheck. A template literal may only
  resolve to registered names; never interpolate free values. Names cannot be
  renamed once live; version instead (`…_v2`).
- Props are camelCase metadata: enums, counts, booleans, lengths. Name them
  `objectAdjective` (`filterType`, `valueCount`), `is`/`has` for booleans,
  `Date`/`Timestamp` suffixes for times. Encode "metadata only" in parameter
  types and shared `sanitize*()` helpers so raw content is a type error.
- Global dimensions ride as super properties: `v4BetaEnabled` is registered in
  `_app.tsx` on identify, re-registered by `setReadPath.ts` when it changes,
  and unregistered on sign-out. For org/project segmentation, PostHog group
  analytics is the documented mechanism (not wired up yet).
- Server events go through `ServerPosthog` with names distinct from every
  client event; reusing a name double-counts.
- The HIPAA region runs no product analytics. Both SDKs gate on
  `web/src/features/posthog-analytics/productAnalyticsAvailability.ts`: the
  browser SDK is not initialized (its `init()` fetches remote config, so skip it
  rather than opting out after), and `ServerPosthog` is `disable()`d. Missing
  env vars are not a gate (`ServerPosthog` falls back to Langfuse's telemetry
  key). Never add a per-call-site region list or a client that bypasses that
  module.

## Rules

PR #14929 (the filter/search-bar taxonomy and its `isV4` dimension) is the
worked example for all six.

1. **Privacy first.** Safe: `type`, `column`, `operator`, a field `key` (a name,
   not a value), counts, lengths (`queryLength`, not the text), enums,
   `tableName`, booleans. Never: filter values, search text, AI prompts,
   userId/sessionId, metadata content, tag names. Never pass a whole state
   object (such as the filter state); it carries values. Grep any event you
   touch for raw values. A client `before_send` is
   only a backstop for last-mile secrets (tokens in URLs) and for disabling
   capture on publicly embedded views.
2. **Capture at the intent seam**, the per-action function the user triggered
   (`updateFilter`, `commit`), not the shared setter (`setFilterState`), which
   also fires on saved-view restores, URL navigation, and defaults.
3. **Fire once per action.** Guard no-op triggers (a blur with no change).
   When one emitting handler calls another, suppress the inner emit. Watch for
   stale baseline refs when an external-sync path commits through the raw
   setter.
4. **Carry the segmentation dimension, populated.** For Langfuse that is v3 vs
   v4: put `isV4` on every relevant event, from the surface at the moment of the
   action. A component prop defaulting to `false`/`"unknown"` is worthless
   unless every call site forwards it; verify the emitted value. The super
   property is a backstop, not the source.
5. **Cover every sub-path of a surface.** A handler that calls the setter
   directly (keyed metadata and score facets are the classic case) emits
   nothing. Enumerate the surface's actions and confirm each emits.
6. **Verify live.** Spy on `window.posthog.capture` (or the ingest POST) with
   Playwright and assert the action fires exactly once, the dimension is
   correct (a v4 surface vs a v3 surface), and no payload contains a raw value,
   search text, prompt, or id. A green typecheck is not verification.

## Workflow

Write the tracking plan (questions, events and props, key dimension), register
the events, wire `capture()` following the rules, verify live, then put the
taxonomy table and an explicit "metadata only, no raw values" note in the PR.
Fix pre-existing leaks you pass.

## Session replay

Replay is a separate data-export surface. Follow
[`client-telemetry-privacy.md`](../security-review/references/client-telemetry-privacy.md)
for any change to `posthog.init`, replay configuration, or a renderer that
shows customer-controlled data. Replay-only changes need its data-boundary plan
and recorder probe, not an analytics event.
