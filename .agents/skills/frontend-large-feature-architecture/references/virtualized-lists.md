# Virtualized lists

The virtualizer (`@tanstack/react-virtual`) owns visibility and positioning
only. Rows must not own feature state, effects, subscriptions, data loading, or
workflows.

## Failure mode

Scroll rerenders the virtualizer; the parent recreates callbacks, config, or row
wrappers; unchanged rows get new props; row effects and load state refire; live
`measureElement` re-measures DOM that Google Translate has mutated; the
measurement updates virtualizer state and rerenders the same rows again. This is
leaked state ownership, not a memoization bug: scroll and measurement must
update only the smallest integration boundary.

## Browser translation

Google Translate wraps and replaces text nodes after React commits, changing row
heights outside React's data flow. Langfuse must work under translation: do not
add `translate="no"` to product UI unless product explicitly chooses that.

## Rules

- Do not combine live `measureElement` with translated, text-heavy rows. Use
  fixed estimates plus overscan for simple rows, or controlled measurement for
  dynamic rows: `web/src/features/sessions/useStableVirtualRowMeasurement.ts`
  observes the row shell, defers commits while scrolling, and clamps height
  oscillation before `resizeItem`.
- Row state that must survive virtualization lives in the list's view-scoped
  store, never a global store.
- Scrolling may rerender the virtualizer, not unchanged expensive row content.
- Feature-scoped row containers belong under `src/features/*`.

## Verify

Use temporary logs to see whether scroll causes remounts, prop changes,
measurement loops, or refetches; remove them before shipping. Check with
browser translation on, horizontal resize, and small vertical scroll deltas.
