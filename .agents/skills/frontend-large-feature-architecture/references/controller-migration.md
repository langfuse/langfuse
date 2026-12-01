# Controller migration

Use when one component or hook owns data fetching, route glue, filters,
table/list state, selection, drawers, actions, and expensive rendering. The
target is clear ownership, not "everything in a store". Do not design the
perfect final feature; make the next change safer than the last.

## Per PR, write down

- the controller problem targeted and the boundaries improved;
- what behavior changes on purpose and what must stay; a UI simplification such
  as gating render behind a loading state is often the right call;
- what instrumentation or tests prove the slice worked;
- what remains spread, and the next recommended slice (record these in the
  feature README).

## Path

1. Map every state group, query, derived value, effect, callback, action, and
   expensive child the controller owns.
2. Classify state: server/query, route, persisted browser, high-frequency local
   UI, derived view data, imperative integration, one-off modal/form state.
3. Instrument one interaction (row selection, scroll, filter change, drawer
   open, wizard step, saved view) and measure what rerenders, remounts,
   refetches, or recalculates.
4. Pick one boundary and the lightest tool: a pure helper or action extraction
   first; a local store only when selective subscriptions or per-mount
   persistence are needed.
5. Move mutations into named actions, split containers (subscribe, fetch) from
   views (render props), move data preparation into pure functions, bridge
   query state through a named hook or action, and isolate virtualizers,
   observers, listeners, and timers in narrow integration hooks.
6. Update the feature README, remove debug instrumentation, repeat.

## Feature-specific first slices

- **Traces and observations tables**: row selection, select-all, batch actions,
  or expensive cell wrappers.
- **Session detail and events**: isolate virtualization, lazy-row load state,
  and dynamic measurement from row content.
- **Experiment result tables**: selected-row state, filter-target mapping,
  run/evaluation batch actions, or pure comparison-column helpers.
- **Experiment creation wizards**: separate submitted form data from display
  state (active step, prompt labels, schema display names, evaluator
  selection).
- **Prompt management**: split route/query state, label/version selection,
  history data preparation, and mutation workflows.
- **Eval templates and evaluator forms**: extract form defaults, model/provider
  preparation, validation helpers, and submit workflows before adding a store.
- **Datasets and dataset runs**: isolate active-cell/compare-field state, table
  selection, run comparison preparation, and upload/import workflows.

Existing hooks covering part of this are partial migration, not proof the
surface is healthy.

## Done when

- A local state change wakes only components that selected it.
- The page no longer rebuilds columns, filters, row wrappers, and callbacks for
  unrelated row-level changes.
- Complex workflows run without rendering the page.
- The README names what improved, what remains spread, and the next target.

Avoid replacing a giant component with a giant global store, and moving all
state at once without measured acceptance criteria.
