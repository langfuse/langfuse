---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test is skipped, disabled or commented out.
keywords:
  - "it.skip"
  - "test.skip"
  - "describe.skip"
  - "xit("
  - "xdescribe("
---

## Rule

Flag skipped or commented-out tests being added unless a TODO next to them names the ticket or the condition for bringing them back. The ticket is a public issue, not an internal id.

## Guidance

Put the restoration condition next to the skip so someone can tell when to re-enable it.

“TODO: flaky” gives no restoration condition. If using a ticket instead, link the public issue.

## Example

### Invalid

```ts
it.skip("renders the first chunk before the stream closes", testStreaming);
```

### Valid

```ts
// TODO: Re-enable when the emulator emits partial response chunks.
it.skip("renders the first chunk before the stream closes", testStreaming);
```

## When this does not apply

Active tests need no restoration note.
