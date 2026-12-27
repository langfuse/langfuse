---
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.servertest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test relies on seeded data, shared fixtures or execution order.
---

## Rule

Each test produces the same result when run alone, in a different order, or in parallel. Its setup provides the data it needs, and its writes cannot change another test’s inputs or results.

## Example

For example, the rename test uses the project created by the preceding create test. Running rename alone fails, and running both in parallel races. Create a fresh project inside the rename test, rename it by ID and assert its new name. Both tests can now run independently.

## When this does not apply

Tests can share read-only fixtures or use the same fixture factory. Each test gets its own copy of any fixture it modifies.
