---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A type, schema or deleted path may make a regression impossible at runtime.
keywords:
  - "schema validation"
  - "unreachable state"
---

## Rule

Regression tests cover reachable failures. A test is obsolete when types, schemas or a deleted path make the failure impossible for all runtime inputs.

## Guidance

A cast can force `status: "archived"` into a formatter after that status is removed. The formatter needs no such test if all HTTP payloads and persisted rows are validated first. If old rows bypass validation, the regression remains reachable and belongs in a test at that boundary.

## When this does not apply

Keep coverage if untyped payloads can still reach the bug.
