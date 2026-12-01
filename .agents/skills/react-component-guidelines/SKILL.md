---
name: react-component-guidelines
description: Use when creating or changing a React component in web; covers props interfaces, composition, variants, overlays, icons, and styling ownership.
---

A component is only reusable if it is isolatable: it must not leak
implementation details or depend on where it is placed. Its props are its
interface, so make them explicit and unambiguous. Unused props, `className`/
`style` props, `null` renders, overlay triggers abstracted with their content,
and multiple component exports per file already fail lint; the rules below are
the ones lint cannot judge.

## Props

- No default values unless they bring a major ergonomic benefit.
- Avoid optional props.
- No conflicting props (for example both `onClick` and `onSelect`).
- Prefer `Pick<>` over `Omit<>` for prop types. When spreading props, `Pick<>`
  out the props the component applies manually.
- Use discriminated unions to express intent and make impossible states
  unrepresentable (no `loading: true` with non-null `data`), instead of
  nullability or runtime checks.
- Do not export internals such as `cva` classes or helpers.

## Composition

- A component must own meaningful presentation or complex logic. When most
  logic is JSX-independent, use a pure function and keep trivial JSX at each
  call site; use a hook only when lifecycle or state is required.
- No polymorphic components. One component owns one presentation (do not switch
  between a button and an icon via mode props) and one workflow (separate
  create, update, and delete dialog controllers rather than one `mode` prop).
- Extract only what is shared. Share presentation through a presentational
  component; share only state or behavior through a wrapper or render-prop
  component and let each call site render its own presentation.
- A variant that changes layout, actions, or interaction is a different
  component. Duplicate that small markup, or share chrome through a slot that
  styles the caller's element (`InputControl` with Radix `Slot`).
- Margin belongs to the parent; a component defines only its own inner spacing
  (linted only in `src/components/**`).
- Variants own the complete class set for every CSS property they change, with
  exactly one branch supplying each property (`cva`, conditions, or lookup
  tables). Never rely on `cn`/tailwind-merge, CSS order, or specificity to
  resolve conflicting classes.

## Overlays

- Build reusable overlays on `DropdownMenuController`, `PopoverController`, or
  `DialogController` and leave trigger presentation in the caller.
- Do not expose a prop that could be wired to behavior the component does not
  own; own that behavior instead (a tab owns its menu rather than taking an open
  flag). Put shared permissions, analytics, or mutations in a feature-specific
  wrapper around the reusable overlay.
- When content depends on the action that opened it, pass the full payload to
  `openDialog(payload)`/`openDrawer(payload)` and render from controller state
  instead of hoisting selection and open state into the parent.
- Keep a controller outside transient overlays that open it: a dialog opened
  from a dropdown item must not live inside `DropdownMenuContent`, which
  unmounts on close.
- Consume the controller's render-prop controls rather than duplicating their
  shape. Abstract trigger presentation as a ref-forwarding component with
  explicit variants, keep `<Trigger asChild>` at each call site, and give it a
  semantic child that forwards ref and props (use `DropdownMenuItem` directly,
  not a `Button` inside it).

## Icons

- Import icons from `@langfuse/icons`; its README owns the typed `size` and
  `color` API. Use `size="lg"` for headers, toasts, and illustrations and
  `base` inside buttons and menu rows.
- Size and colour go on the icon itself, never on a container via `[&_svg]:`
  selectors. Components with an `icon` prop (design-system `Button`,
  `IconButton`, dropdown items) apply size and colour for their variant.
- Centre an icon on a short single-line label, nudging a pixel or two when the
  glyph reads unbalanced; beside multi-line text, follow that block's layout.
- An icon is the same colour as its text or one step lighter, never darker;
  `color="default"` is the usual choice and status colours are the only
  exception.
