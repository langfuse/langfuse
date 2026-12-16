---
area: Architecture
globs: ["web/**/*.ts{,x}"]
applies_when: A component, hook or helper is added or moved for a specific feature.
keywords:
  - "feature colocation"
---

## Rule

Group feature-owned components, hooks, and helpers under `features/<feature>/`, not top-level folders grouped by kind.

## Guidance

A trace filter introduces `TraceFilter`, `useTraceFilter` and `parseTraceFilter`. Keep all three under `features/traces/` instead of splitting them across top-level `components/`, `hooks/` and `utils/`. Someone changing the filter syntax can find the parser beside its consumers.

## When this does not apply

Shared [design-system primitives](design-system-primitives.md) and their variants belong in the design system. A generic picker belongs there; `TraceFilter` stays with traces because it knows which trace fields can be filtered.
