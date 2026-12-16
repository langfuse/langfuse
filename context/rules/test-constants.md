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

Flag tests that hardcode limits, timeouts, or plan values copied from code when the test is not checking that value. Ask to import the constant instead. When the test pins a limit or boundary, keep an explicit expected value.

## Guidance

A pagination test needs enough records to reach page two. Create `PAGE_SIZE + 1` records rather than hardcoding `51`. A different test promising exactly 50 rows per page should assert `50` explicitly. Comparing the result to `PAGE_SIZE` there would let an accidental limit change pass.

## When this does not apply

Pin a literal when testing the actual page limit.
