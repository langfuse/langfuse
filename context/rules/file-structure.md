---
globs: ["web/**/*.ts{,x}"]
applies_when: A frontend file is added, moved or named, or a file exports a component.
---

## Rule

Organize files by the feature that owns them. Keep feature-owned components, hooks and helpers together under `features/<feature>/` rather than in top-level folders grouped by file type.

Export one component per file and name the file after that component. If the props type is named, use `<ComponentName>Props`.

In `fns/` directories, use verb-led function names and match each filename to its exported function, as in `formatNumber`, `parseTimestamp` or `collectMetadataPaths`.

## Example

For example, a trace filter introduces `TraceFilter`, `useTraceFilter` and `parseTraceFilter`. Keep all three under `features/traces/` instead of splitting them across top-level `components/`, `hooks/` and `utils/`. Someone changing the filter syntax can find the parser beside its consumers.

If the filter also exports `TraceFilterActions`, put that component in `TraceFilterActions.tsx`. The filter’s own props can be inline or named `TraceFilterProps`.

## When this does not apply

Shared [design-system primitives](design-system-primitives.md) and their variants belong in the design system. A generic picker belongs there; `TraceFilter` stays with traces because it knows which trace fields can be filtered.
