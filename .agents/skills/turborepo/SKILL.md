---
name: turborepo
description: Use when editing Langfuse's turbo.json, task dependencies, or cache inputs, or when a turbo task replays a stale result or runs before its prerequisites are built.
---

# Turborepo in Langfuse

For Turbo options and defaults, read `node_modules/turbo/docs/README.md`; it
matches the installed version. Generic Turborepo advice that conflicts with the
conventions below does not apply here.

## How the pipelines relate

- `build`, `typecheck`, `test`, and `test-client` depend on `db:generate` and
  `^build`, so turbo builds workspace dependencies first (`@langfuse/shared`
  into `dist`, the `@repo/*` configs). `lint` depends on `^build` and
  `@repo/eslint-plugin#build`.
- A package script run directly (`pnpm --filter web run typecheck`) skips that
  graph and uses whatever `dist` is on disk. Use
  `pnpm exec turbo run <task> --filter=<pkg>` to build dependencies first.
- `db:generate` is never cached: Prisma writes the client into `node_modules`,
  which a cache hit would not restore.
- `@langfuse/native#build` is never cached (host-specific napi binary; Cargo
  caches in `target/`). `worker#test` and `worker#dev` depend on it.
- `pnpm run dev` is `turbo watch dev`; watch reruns tasks on their `inputs`, so
  Prisma regenerates on schema changes, not on ordinary TypeScript edits.

## Caching

- `globalDependencies: [".env"]` and `envMode: "loose"` are deliberate: editing
  the root `.env` invalidates every task, and undeclared env vars reach tasks
  without being hashed. Add a var to a task's `env` when it changes the output
  (as `NEXT_IGNORE_BUILD_ERRORS` is on `build`).
- When a task reads a file outside its package (Vitest reporter, Fern
  definitions, `.env.test`), add it to that task's `inputs` as
  `$TURBO_ROOT$/...`; otherwise turbo replays a result from before the file
  changed (see `web#test`).
- Linked git worktrees share the main worktree's `.turbo/cache` (7.5 GB
  `cacheMaxSize`). Replays and `--force` are covered in root `AGENTS.md`.
- CI restores the cache with `rharkor/caching-for-turbo` in
  `.github/workflows/pipeline.yml`.

## Conventions

- Package-specific overrides go in root `turbo.json` as `pkg#task`; only
  `ai-gateway/turbo.json` has its own file (it extends the root).
- Scripts and CI call `turbo run <task>`; root `package.json` only delegates.
- Explain each new `cache: false`, extra input, or env entry in a comment, as
  the existing entries do.

## Debugging a miss or a stale hit

- `pnpm exec turbo run <task> --filter=<pkg> --dry=json` shows the resolved
  task graph and the inputs and env each hash covers.
- `--summarize` writes a run summary under `.turbo/runs/` for comparing two runs.
