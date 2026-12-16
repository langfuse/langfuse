---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A caller opens a dialog, tooltip or hover card or supplies its trigger.
keywords:
  - "DialogController"
  - "HoverCard"
  - "Tooltip"
  - "initialState"
  - "openCount"
lint: {"@repo/no-abstracted-overlay-trigger": "partial"}
---

## Rule

Compose triggers and overlay content separately.

## Guidance

Prefer rendering toolbar triggers side by side at the call site so their sizes, labels and variants are visible together. Keep permissions, dialog state and forms out of specialized trigger buttons. A toolbar can also receive an action label and callback and render the trigger itself.

A row menu unmounts when the user chooses Delete. If the menu item owns the confirmation dialog, closing the menu also removes the dialog. Keep `DialogController` and its content in the stable row owner. Pass its open callback through `<RowMenu onDelete={openDialog} />`. The menu can now disappear while confirmation stays open.

Overlay owners manage content and open/close state, but must allow callers to supply or replace the trigger. Trigger components must not own the overlay content. Connect triggers through trigger props or controller callbacks rather than hard-coding a button inside the content component. Use `DialogController` for dialogs and follow the render-prop trigger APIs of `Tooltip` and `HoverCard` from the design system. Don't drive `DialogController` from outside open state (`isOpen` or `openCount` props, key remounts, or conditional mount plus `initialState`). Expose a dialog controller render prop that wraps the trigger. `initialState` is only for opening on mount from the URL or saved state. Support triggers nested inside child components by passing trigger props or callbacks—not overlay content.

## When this does not apply

URL or saved state may open a dialog on mount, without ongoing external control.
