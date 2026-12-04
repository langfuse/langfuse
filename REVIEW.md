# Code Review Guidelines

Review changed code for correctness, tenant isolation, performance at scale, and Langfuse domain invariants. Skip issues already enforced by oxlint, TypeScript, knip, or CI tests.

## Architecture & APIs

- Keep components, services, and routers single-responsibility; inject dependencies where testability benefits.
- Return 400-class `BaseError` subclasses (`InvalidRequestError`, `LangfuseNotFoundError`, `LangfuseConflictError`, `ForbiddenError`) for caller/input/state errors rather than letting unexpected 500s bubble or manually wrapping into `TRPCError`.
- Keep public API contracts clean (no internal DB names like `EvalTemplate`/`JobConfiguration` in v2 eval endpoints; update Fern sources when contracts change).

## Frontend & State

- Prefer existing design-system components (`web/src/components/design-system`).
- Flag `useEffect` used for derived state, prop/query mirroring, event handling, or ID-change resets.
- Flag cross-component CSS descendant selectors, overlays portaling to `<body>` instead of `<Layer>`/`useLayerContainer`, and dropdown-opening-modal lifecycle bugs (Dialog must be a sibling).
- Flag non-sentence-case headings/labels, missing `ph-no-capture` on user-controlled sensitive UI content, dynamic customer values in `title` attributes inside `ph-no-capture`, and noisy low-signal PostHog toggle events.

## Security & Performance

- Verify RBAC/project scoping on every endpoint (`ctx.session.projectId`, `throwIfNoProjectAccess`, `visibleRuleWhere` / `visibleModelsWhere`).
- Flag unindexed ClickHouse scans, `FINAL` on `events`, missing `project_id` / time-window filters, and redundant `JSON.parse` in ingestion paths.
- Flag outbound URL fetches without SSRF validation or leaked secrets/PII in logs, toasts, or analytics.

## Tests

- Flag tautological tests, mock-only assertions, and tests that would pass without the fix.

## Finding Taxonomy

- **Defect**: correctness, security, data loss, or scale regression (must fix).
- **Convention**: violation of a durable Langfuse domain contract not covered by lint.
- **Nit**: optional polish (keep minimal).
