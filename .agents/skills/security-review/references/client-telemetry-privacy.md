# Client telemetry and session replay privacy

This file owns the session replay privacy rules for both implementation and
review. The `posthog-instrumentation` skill owns analytics events.

## Threat

Analytics and session replay can export customer-controlled data to a third
party even when no explicit event sends it. Replay recorders observe rendered
DOM, attributes, portals, network metadata, and optional console or custom
events. Input masking does not protect a value later rendered as text, and a
compliance-sensitive deployment must not start recording just because
telemetry credentials exist.

## Langfuse controls

- `web/src/pages/_app.tsx` owns PostHog init: replay is off unless a Cloud
  region is set and product analytics is available (the HIPAA region
  initializes no client at all), `maskAllInputs` plus a `contenteditable` mask
  selector as backstops, the `ph-no-capture` block class, and network body
  redaction. `web/src/__tests__/posthog-session-replay-mask.clienttest.tsx`
  covers the gating and masking contract.
- Shared renderers own `ph-no-capture` for any value whose provenance is
  customer-controlled, protecting every caller and the subtree's text,
  attributes, and nested media.

## Required

1. **State the data boundary before implementing.** What ordinary UI stays
   visible, what customer values must never leave the browser, which third
   party receives data, and which deployments are eligible. If the boundary
   includes customer-controlled content, get an explicit product/legal
   decision rather than inferring consent from existing analytics.
2. **Classify by provenance, not element.** Customer-controlled data includes
   trace/observation payloads, dataset items, prompts, generated output,
   evaluator/code input, identifiers, names, tags, comments, metadata, schemas,
   provider options, media/URLs, and values copied into `title`, `aria-*`, or
   other attributes. Ordinary text can be as sensitive as an `<input>` value.
3. **Block the smallest shared renderer** that owns the value, covering the
   whole subtree, rather than a page-by-page selector list.
4. **Follow DOM topology.** Check read-only, edit, history, diff, loading,
   empty, virtualized, hover, and dialog variants. Portaled content sits
   outside a blocked trigger and needs its own boundary. Custom editors,
   syntax highlighters, and `contenteditable` elements are not covered by
   input masking.
5. **Gate by explicit eligibility.** Replay defaults to off; enable it only for
   approved hosted deployment classes. Keys, hostnames, or remote flags never
   replace the local gate.
6. **Cover non-DOM exports.** Keep request/response body redaction even when
   the DOM is blocked, and keep raw customer values out of analytics
   properties, console capture, custom replay events, error breadcrumbs, and
   URLs.
7. **Prove the emitted replay, not the JSX.** Config tests for eligible,
   compliance-restricted, and unknown/self-hosted deployments; component tests
   for shared block boundaries; and, for meaningful masking changes, a
   real-browser recorder probe with unique sentinels in ordinary text, native
   inputs, custom editors, blocked subtrees, attributes, and portals that shows
   sensitive sentinels absent and intended UI text present.
