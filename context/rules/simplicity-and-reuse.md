---
area: Architecture
globs: ["**/*"]
applies_when: A change adds an abstraction or reimplements behavior available elsewhere.
---

## Rule

Reuse and extend existing functionality. Keep solutions simple.

## Guidance

A second export format uses tabs instead of commas but has identical quoting and escaping rules. Rather than copying the CSV writer or introducing a registry, give the existing writer a delimiter option. Verify that a field containing a tab is quoted in the tab-separated output.

## When this does not apply

Keep a one-off interaction local to its feature when supporting it in a shared component would expose an option other callers should avoid. Compose existing primitives first. Promote the behavior when a shared use case becomes clear.

Incompatible escaping rules may warrant a separate parser.
