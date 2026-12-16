---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test uses a literal limit, timeout or plan value from production code.
keywords:
  - "page size"
  - "plan limit"
  - "timeout"
---

## Rule

Import production constants for limits, timeouts and plan values used in test setup. Use an explicit expected value when the limit or boundary itself is the contract under test.

## Guidance

A pagination test needs enough records to reach page two. Create `PAGE_SIZE + 1` records rather than hardcoding `51`. A different test promising exactly 50 rows per page should assert `50` explicitly. Comparing the result to `PAGE_SIZE` there would let an accidental limit change pass.

## When this does not apply

Pin a literal when testing the actual page limit.
