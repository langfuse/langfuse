---
area: Tests
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test is added or changed to verify behavior or interactions with a collaborator.
keywords:
  - "regression test"
  - "tautological assertion"
  - "toHaveBeenCalled"
  - "toHaveBeenCalledOnce"
  - "toHaveBeenCalledTimes"
  - "mock.calls"
lint: {"@repo/storybook-play-no-implementation-detail-assertions": "related"}
---

## Rule

Keep tests fast, use few or no mocks and verify behavior that fails without the change. Avoid tautologies, checks that only confirm code removal and assertions on mock calls alone.

## Guidance

A retry sends a receipt to the wrong address. `expect(send).toHaveBeenCalledOnce()` passes both before and after the fix. An assertion on the recipient and receipt catches the wrong address.

Use distinct buyer and billing addresses in the fixture so the old behavior fails. Checking that the old address helper disappeared would not catch the bug.

## Example

### Invalid

```ts
expect(send).toHaveBeenCalledOnce();
```

### Valid

```ts
expect(send).toHaveBeenCalledWith({
  to: "buyer@example.com",
  receiptId: "receipt-42",
});
```

## When this does not apply

A call count can supplement a meaningful assertion. When the interaction itself is the contract, checking the arguments can establish the outcome.
