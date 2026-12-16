---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component exposes behavior props, accepts caller-controlled state or maintains internal defaults.
keywords:
  - "controlled behavior"
  - "component ownership"
  - "externally managed state"
  - "delegated actions"
  - "defaultValue"
  - "defaultOpen"
  - "controlled component"
  - "uncontrolled component"
---

## Rule

Design props so callers cannot wire component-owned behavior to an unrelated control. Give each state value one owner. Never switch the same value between controlled and uncontrolled modes within a component.

## Guidance

Prefer the uncontrolled wrapper unless the caller needs to coordinate state. A picker can expose a controlled selection for a form while keeping its active keyboard option and popover visibility local.

A tab accepts `menu={{ open }}` so a caller can accidentally mark tab A active when tab B’s menu opens. Give each tab its own menu and derive its active styling from that menu.

For a picker, `const value = props.value ?? localValue` silently changes ownership when `value` becomes undefined. Let an uncontrolled wrapper own the value and pass it to `<Picker value={value} onChange={setValue} />`. The picker itself has no fallback state.

## When this does not apply

Reusable overlays such as `DialogController`, `Tooltip` and `HoverCard` let callers supply triggers as described in [overlay triggers](overlay-triggers.md). Independent hover state does not create a second selection mode.
