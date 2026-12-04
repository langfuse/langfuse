# Agent Guidelines for `web`

- Pages Router (`src/pages/`) is the primary app router; do not keep both `foo.ts(x)` and a `foo/` directory for the same route.
- Check `src/components/design-system` before creating or reusing `src/components/ui` primitives; ask before installing missing Shadcn primitives.
- Charts and dashboards: read `src/features/widgets/components/usePreparedWidgetChart.ts` first; presentation decisions live in the preparer, not chart components.
- Filtering/search bar: read `src/features/search-bar/README.md` before changing filter grammars or registries. Topics: read `src/features/topics/README.md`.
- Internal-only UI features use `useInternalFeaturesEnabled()` and `InternalFeatureBadge`; render scores with `<ScoreTag>` (`src/components/ScoreTag.tsx`).
- Do not use `useEffect` to derive render state, mirror props/query data into state, handle user events, or reset state on ID changes. Derive during render, act in event handlers, or mount a keyed child. Reserve `useEffect` for external systems (subscriptions, listeners, observers, timers, imperative APIs).
- Overlays portal into layer containers (`LAYER_ORDER` in `_document.tsx` via `useLayerContainer` / `<Layer>`); never let a Radix/Vaul `*.Portal` fall back to `<body>`. When a dropdown opens a modal, render the Dialog as a sibling.
- Prefer `gap-*` over `space-x-*`/`space-y-*` in flex layouts, `cva` + `cn` for style variants, and banner-offset utilities (`top-banner-offset`, `h-screen-with-banner`) over raw `top-0`. Avoid `!` Tailwind overrides.
- tRPC and REST handlers throw `BaseError` subclasses (`packages/shared/src/errors/`) and let middleware map status codes; do not `try/catch` and rethrow as `TRPCError`.
- Public API routes use `src/features/public-api/server/withMiddlewares.ts` and strict schemas in `src/features/public-api/types/*`. Observations v2 pagination ends only when `meta.cursor` is absent. Public eval endpoints keep `evaluators` and `evaluation-rules` separate without leaking `EvalTemplate` or `JobConfiguration` names.
- Notifications & privacy: register static toast intents in `src/features/notifications/toastOperations.ts` (never resource IDs, names, messages, or URLs); classify error toasts via `errorOrigin`/`errorCategory` (`classifyTrpcToastError` for tRPC). Wrap customer-controlled UI text in `ph-no-capture` (never put raw customer data in PostHog properties or HTML `title` attributes inside replay boundaries); avoid instrumenting low-signal local UI toggles.
- Testing: put DB-free server unit tests under `src/__tests__/server/unit/**` to skip Postgres `globalSetup`; HTTP public API tests require a server started with `.env.test` (`pnpm exec dotenv -e .env.test -e .env -- pnpm --filter web run dev`); keep tests order-independent and restore shared state in `afterAll`; pass Vitest paths relative to `web/`; preserve the `vitest.config.mts` server-test project split.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
