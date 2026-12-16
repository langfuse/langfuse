---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A type, schema or deleted path may make a regression impossible at runtime.
keywords:
  - "schema validation"
  - "unreachable state"
---

## Rule

Remove regression tests when types, schemas, or deleted paths prevent the bug. Check that runtime inputs cannot bypass those protections.

## Guidance

A test forces `status: "archived"` through a cast after that status is removed. Check whether an HTTP payload or persisted row can still supply it. If every input is validated before reaching the formatter, remove the impossible formatter case. If old rows bypass validation, keep coverage at that boundary.

## When this does not apply

Keep coverage if untyped payloads can still reach the bug.
