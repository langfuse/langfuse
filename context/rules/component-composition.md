---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component introduces variants, accepts caller-rendered content or delegates rendering.
keywords:
  - "InputControl"
  - "Radix Slot"
  - "component variant"
  - "ReactNode"
  - "ReactElement"
  - "render prop"
  - "function as children"
lint: {"@repo/no-node-slot-props": "partial"}
---

## Rule

Keep related variants together. Presentational components should own markup and styling through structured, typed content props rather than arbitrary `React.ReactNode` or `React.ReactElement` slots.

## Guidance

Use [narrow public APIs](narrow-component-apis.md) over a shared internal implementation. `StackedBarChart` can select a layout internally instead of asking callers to combine chart flags. For exceptional content, offer a separate `CustomTooltip` rather than widening the standard `Tooltip` label to arbitrary markup.

Keep [loading and loaded states](component-loading-states.md) together when they share the same structure.

A card takes `title: React.ReactNode`, so each caller supplies its own heading, font and spacing. Accept `title: string` and render the heading inside the card. Keep a compact spacing variant alongside the default. If an editable variant replaces the heading with a form and adds Save and Cancel actions, give it a separate component even if it repeats a little markup.

## When this does not apply

Use `children` for natural composition, not to bypass owned presentation. For shared chrome around a specialized control, style the caller’s element through a slot as `InputControl` does with Radix `Slot`. Headless behavior components can delegate rendering through function children or render props such as `renderX`.
