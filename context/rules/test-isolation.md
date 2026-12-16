---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test relies on seeded data, shared fixtures or execution order.
keywords:
  - "beforeAll"
  - "beforeEach"
  - "shared fixture"
  - "test order"
---

## Rule

No dependencies on other tests, execution order, or another test's seeding.

## Guidance

The rename test uses the project created by the preceding create test. Running rename alone fails, and running both in parallel races. Create a fresh project inside the rename test, rename it by ID and assert its new name. Both tests can now run independently.

## When this does not apply

Independent tests may reuse a fixture factory.
