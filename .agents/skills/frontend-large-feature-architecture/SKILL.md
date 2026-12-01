---
name: frontend-large-feature-architecture
description: |
  Use when building or refactoring large, state-heavy Langfuse frontend features:
  virtualized lists, big tables, controllers, Zustand stores, row selection,
  re-render performance, or memoization.
---

# Frontend large feature architecture

A "controller" is a component or hook that owns feature logic: data fetching,
view state, effects, actions, and expensive rendering. The failure mode is one
controller owning too many changing responsibilities and waking too much UI.

## Ownership model

- The page/view owns lifecycle and creates feature-scoped dependencies.
- Server state stays in tRPC/React Query; route state stays in router/filter
  hooks.
- Page-instance and high-frequency UI state (filters, selection, expanded rows,
  drawers, peek, lazy-row state) lives in a per-mount vanilla Zustand store; see
  [`references/local-feature-state.md`](references/local-feature-state.md).
  Global stores are only for state shared across routes or features.
- Context provides a stable store instance or action owner, never a value that
  changes on selection, hover, or scroll.
- A feature with both store state and React Query data needs an explicit bridge
  in a named hook or action.
- Data preparation is pure: fetched data -> compiled UI data -> render.
- Complex workflows are plain functions in `actions/*.ts` or store actions,
  callable without rendering. The component wires hooks and passes the store,
  `queryClient`, or mutation callbacks in. Do not drill props so a button can
  run feature logic, and do not leave a workflow inline in the page because the
  page has every hook in scope.
- Rows, cells, and items are view-only behind narrow containers.
- Shared `src/components/*` exports stay context-free (explicit props); a
  feature-store hook there breaks callers that do not mount the provider.
- Effects are external-system integrations only; an effect that writes store
  state calls an idempotent store action. For effect removal and seeding state
  from loaded data, follow
  [`../refactor-react-effects/SKILL.md`](../refactor-react-effects/SKILL.md).
- Do not fix re-renders with `useMemo`/`useCallback`/`memo`; split components
  and fix the state boundary. Memoize only for a measured cost, or when
  referential stability is a correctness requirement (a dependency of a real
  integration effect or a data-fetching hook).
- Large feature folders keep a short `README.md` owner map; see
  [`references/feature-readmes.md`](references/feature-readmes.md).

## Migration

Traces, observations, sessions, experiments, prompts, evals, and datasets are
mostly controller-heavy legacy. Do not copy them as examples. Move the slice
you touch toward this model; do not keep a legacy shape just to keep a change
small. For the step-by-step path and per-feature first slices, read
[`references/controller-migration.md`](references/controller-migration.md).

For virtualized lists, row measurement, and browser translation, read
[`references/virtualized-lists.md`](references/virtualized-lists.md).
