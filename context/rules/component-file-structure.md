---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component file, exported component or named props type is added or renamed.
keywords:
  - "Props"
  - "component filename"
lint: {"@repo/component-file-structure": "partial", "check-file/filename-naming-convention": "partial"}
---

## Rule

Export one component per file and match the filename to the component. Props types can be inline or named `<ComponentName>Props`.

## Guidance

`TraceRow.tsx` exports both `TraceRow` and `TraceActions`, and calls the row props `RowOptions`. Move the exported actions to `TraceActions.tsx` and rename the row type to `TraceRowProps`. A caller looking for `TraceActions` can open the matching file directly.

## When this does not apply

Inline props need no named type.
