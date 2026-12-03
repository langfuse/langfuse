# Local feature state

Langfuse pages are local-state heavy: filters, saved views, selected and
expanded rows, drawers, peek navigation, lazy row load state, and view-local
actions. That state belongs to one mounted page instance, so keep it in a
per-mount store, not a global one. Do not promote state globally to avoid prop
drilling or to shrink a component.

## When to add a store

Add a local vanilla Zustand store only when state is high-frequency, shared
across subtrees of the mounted feature, or must survive row/item remounts. Do
not add one just to make a PR look architectural: an inline workflow,
duplicated option shaping, or a large column builder usually needs an action or
pure helper first.

## Shape

1. The page/view creates one store instance with lazy `useState`, not
   `useMemo`: the store is stateful infrastructure with an identity, not a
   render-time cache. `useRef` is fine only when imperative setup needs it.
2. Keep store creation pure; push changing route/query inputs in through named
   store actions such as `init(...)` or `resetForFeature(...)`.
3. Context provides only the stable store instance.
4. Components subscribe to the smallest useful slice (a boolean, not the
   object).
5. Mutations are named store actions; workflows live in `actions/*.ts` and take
   the store or a small dependency object. Export a pure helper next to an
   action for substantial data shaping so it is testable without rendering.

## Anti-patterns

- A table/list component owns selection, filters, columns, routing, peek state,
  batch actions, dialogs, and expensive cells.
- A callback depends on an inline config object and changes identity every
  render.

For migrating an existing controller step by step, read
`controller-migration.md`.
