---
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.servertest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test uses a production limit, timeout or plan value in its setup or assertions.
---

## Rule

Use production constants when test data must track production configuration. When the value itself is part of the contract under test, assert the expected value independently of the production constant.

## Example

For example, a pagination test needs enough records to reach page two. Create `PAGE_SIZE + 1` records rather than hardcoding `51`. A different test promising exactly 50 rows per page should assert `50` explicitly. Comparing the result to `PAGE_SIZE` there would let an accidental limit change pass.

## When this does not apply

Values chosen solely for a test fixture can be local literals; they do not need production constants.
