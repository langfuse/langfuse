---
name: refactor-react-effects
description: |
  Use when adding, reviewing, or removing React useEffect in Langfuse frontend
  code: derived or synced state, forms seeded from query data, workflows inside
  components, or clearing effects from a module.
---

# Refactor React effects

Use an effect only to synchronize with a concrete system outside React: a
subscription, observer, browser listener, timer, or imperative third-party API.
Before adding or keeping one, answer:

1. Which external system is synchronized?
2. What starts or updates the synchronization?
3. What cleanup prevents leaks or duplicate subscriptions?
4. Why can an event handler, query API, render derivation, keyed remount, or
   conditional mount not own it?

No concrete answer to 1 means no effect. Do not dodge the design with
`useLayoutEffect`, a wrapper hook, dependency-lint suppression, or a disable
comment. An effect that writes React or Zustand state from props or query data
is presumed removable: it paints a frame from incomplete state, then races user
input (typing before the query settles gets clobbered).

For large features, stores, and controllers, also read
[`../frontend-large-feature-architecture/SKILL.md`](../frontend-large-feature-architecture/SKILL.md).

## Decision rules

Apply in order:

1. **Derive during render.** Keep no synchronized copies. When client state
   refers to server data (selected row, active id), store only the user's
   intent and derive the effective value from query data in render; expose it
   through one selector or hook so callers cannot bypass the validity check.
2. **Gate on required data.** The query-owning parent renders loading/error
   (prefer a skeleton matching the final layout; `<Spinner />` is the minimal
   fallback) and mounts the stateful child only once data exists, seeding its
   `useState` from props. Golden example:
   `web/src/features/monitors/pages/EditMonitorPage.tsx`. Define a form only
   where all its defaults are ready; the create-mode `useForm` plus `form.reset`
   effect in
   `web/src/features/playground/page/components/CreateOrEditLLMToolDialog.tsx`
   is the anti-pattern.
3. **Make reset semantics explicit.** For entity-scoped local state, pick one:
   preserve the draft across refetches, remount a child keyed on the entity id
   (never on `updatedAt` or a version unless every refetch should discard
   edits), reset on an explicit user event, or drop local state and use the
   query value.
4. **Run actions from events.** Submits, mutations, navigation, notifications,
   and async workflows run in the initiating handler, `actions/*.ts`, or store
   actions, which take the store, `queryClient`, or `mutateAsync` as arguments.
   No "flag becomes true, effect acts" and no "mutation completed" flag; put
   follow-up work in the mutation callback or the action.
5. **Keep real integration effects narrow.** Symmetrical setup and cleanup, in
   a narrow integration hook or container, with no data derivation mixed in.
   Prefer `useSyncExternalStore` when it models the integration. Turn a
   precondition into a component boundary (`{ready ? <Player /> : null}`) so
   mount means connect; a `key` gives a fresh lifecycle. In a module that is
   free of direct effects, reuse an existing central integration hook rather
   than a new feature-local wrapper.

Prefer UI solutions over code: a loading state plus gated render deletes more
complexity than a behavior-preserving refactor. Changing behavior to simplify
(a skeleton instead of a half-ready form) is an improvement, so
characterize-then-refactor rarely fits.

## Smells

`useEffect(() => setX(f(y)), [y])`; fetching then mirroring into state;
flag-then-effect actions; effect chains where one write triggers the next;
resetting state when an id or prop changes; guarding an integration inside an
effect instead of mounting after the precondition. The
`react-you-might-not-need-an-effect` lint flags these only in
`src/components/design-system/**` and `src/features/in-app-agent/**`.

## Workflow

1. **Behavior boundary.** Identify the state owner, query owner, user events,
   external systems, and loading/error states. Reuse existing coverage; add
   focused tests only for real risks: draft preservation, entity changes,
   refetches, submits, cleanup.
2. **Inventory** every effect in the target module, including tests and
   stories, and classify each (render derivation, query-to-local-state init,
   client/server sync, user-event workflow, external integration, test
   harness) with its trigger, what it writes, and the replacement:

   ```bash
   rg -n '\b(use(?:Layout)?Effect|React\.use(?:Layout)?Effect)\b' 'web/src/features/<feature>'
   ```

3. **Refactor one seam at a time:** derive, split the data parent from the
   stateful child, move work to handlers or actions, isolate integrations, then
   delete dead state, guards, dependencies, and imports. Do not bundle file
   moves or visual changes into the same slice.
4. **Finish the submodule.** Re-inventory after each slice. Account for every
   original effect; confirm none merely moved behind a wrapper, refetches do
   not overwrite edits, entity changes have deliberate preserve/reset
   semantics, and workflows run without rendering. Document remaining real
   integration effects.
5. **Verify** with focused client tests, `pnpm --filter web run lint`,
   typecheck when interfaces changed, a browser pass for user-visible flows,
   and a final inventory.

Do not add or change effect lint rules or pre-commit checks in this workflow;
that is separate, explicitly requested work.

For module audits, report a table of effect location, classification,
replacement, and status, plus each retained effect with its external system.
