---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: Multiple cases exercise similar inputs or overlap existing coverage.
keywords:
  - "test.each"
  - "it.each"
  - "boundary cases"
---

## Rule

Flag duplicates of existing coverage, and multiple tests where one meaningful test is enough. Suggest which one to keep. One representative input per distinct contract or path, plus each boundary.

## Guidance

Suppose a page size accepts integers from 1 to 100. Tests for 20, 30 and 40 exercise the same ordinary path. Keep 20, then cover 0, 1, 100 and 101 to pin both boundaries. Keep a separate malformed-input case if parsing takes a different path.

## When this does not apply

Distinct error paths merit separate cases.
