# Web

## Read first

- Topics access, result queries, run controls, or map interactions: `src/features/topics/README.md`.
- Search bar or any filtering UI or grammar: `src/features/search-bar/README.md`. New filterable views extend its `FilterState` contract; never fork it.
- Charts, dashboards, or chart formatters: `usePreparedWidgetChart` and `VisualizationFrame`. Formatting, colors, axis scale, and overload are decided in the preparer, not in chart components.
- Entitlements: `src/features/entitlements/README.md`. Internal-only UI: `src/features/feature-flags/README.md`.
- Platform topology (web, worker, Postgres, ClickHouse, Redis, S3): https://langfuse.com/handbook/product-engineering/architecture

## Tests

- Server tests (`*.servertest.ts` under a `server/` folder) run with `pnpm --filter web run test <file>`; client tests (`*.clienttest.ts(x)`, jsdom) run with `pnpm --filter web run test-client <file>`. Paths are relative to `web/`. Pure server unit tests that need no Postgres go under `src/__tests__/server/unit/`, which skips the DB setup.
- Server tests that call the public REST API over HTTP need a web server on port 3000 using the test database from `.env.test`. `pnpm run dev:web` loads only `.env`, so every call returns 401 `Invalid credentials`; start it with `pnpm exec dotenv -e .env.test -e .env -- pnpm --filter web run dev`.
- Shared-context (non-isolated) server test files restore in `afterAll` whatever they mutate: real timers, env and global stubs, spies, listeners, pending work, module caches. Delete only their own rows and Redis keys; keep shared clients open. Module mocks or singletons without a reset contract need file isolation; the config's source-text classifier is not leak proof.
- Before widening shared-context membership, run the affected files together with one worker and at least two shuffle seeds (`--sequence.shuffle.files --sequence.seed=<n>`). Fix order dependence; no retries or longer timeouts.
- Don't extract private helpers into separate files only to test them; keep them local unless the user asks or they are reused.

## UI

- Net-new feature code goes under `src/features/<feature>/`, not top-level folders grouped by kind.
- When fixing an isolated styling issue in one component, create or update its story first (`storybook` skill).
- Ask the user before installing a new shadcn/ui component.
- A score shown in the UI always shows its level (trace, observation, session, experiment) and color via `<ScoreTag>`.
- Use `useEffect` only to sync with a named external system (subscription, listener, observer, timer, imperative API) with setup and cleanup, never to derive state, mirror props or query data, react to user actions, or reset state on an ID change. Don't evade this with `useLayoutEffect`, wrapper hooks, or disabled dependency checks. See the `refactor-react-effects` skill.
- When a fix needs another effect, ref, or guard to keep state in step, give that state one owner (a store action, a value derived in render, or a pure function) and delete the syncing code. That restructure is part of the fix.
- In flex layouts use `gap-*`, not `space-x-*` or `space-y-*`. Treat `!` Tailwind classes as a smell and fix the owning layout, variant, or primitive.
- When changing shared UI or table patterns, update sibling variants too, including hidden columns and states.
- Viewport-anchored sticky, fixed, or absolute elements use `top-banner-offset`, `pt-banner-offset`, `h-screen-with-banner`, or `min-h-screen-with-banner` instead of `top-0`, so banners don't overlap the UI.
- To put something on top, use a layer, not a z-index: the app is isolated in `#__next`, so its z-indexes cannot escape. Every overlay portals into a layer, never `<body>`: Radix and Vaul `*.Portal` through `useLayerContainer` (the `ui/*` wrappers already do), bespoke content through `<Layer name>`. `panel` is for docked side surfaces (Sheet, Drawer, table peek); `modal` is for blocking Dialog and AlertDialog.
- A dropdown that opens a dialog must close first: render the Dialog as a sibling of the menu, as `useAddLlmConnectionSelect` does. This is a lifecycle bug; don't fix it by re-ranking layers.
- Internal-only UI uses `useInternalFeaturesEnabled()` and `<FeatureReleaseStatus status="internal">`; don't add per-feature internal flags.
- Direct (non-tRPC) TanStack queries or mutations that can show a global error toast set `meta.toastOperation` from `toastOperations.ts`.
- Move files only with `pnpm --filter web run structure:move <from...> <to-dir>`; never hand-edit import specifiers for a move or `mv` a source file.

## Server and API

- Throw `BaseError` subclasses from `packages/shared/src/errors/` and let them reach the tRPC and REST middleware; don't catch and rethrow them as `TRPCError`.
- Public API routes use `withMiddlewares` and strict request and response types in `src/features/public-api/types/`.
- Public eval APIs keep reusable `evaluators` separate from ingestion-scoped `evaluation-rules`; never leak `EvalTemplate` or `JobConfiguration` naming into the contract.
- Observations v2 pages can be short or empty while `meta.cursor` is set. Stop paging only when the cursor is absent.
- In `src/pages`, don't keep both `foo.ts(x)` and a `foo/` folder; put the route in `foo/index.ts(x)`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
