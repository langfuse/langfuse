---
globs: ["**/*.test.*", "**/*.spec.*", "**/*.clienttest.*", "**/*.servertest.*", "**/*.stories.*", "**/__tests__/**", "**/tests/**", "**/*.rs"]
applies_when: A test verifies behavior or a change makes a covered failure unreachable.
---

## Rule

Keep tests fast, use few or no mocks and verify behavior that fails without the change. Avoid tautologies, checks that only confirm code removal and assertions on mock calls alone.

Cover each distinct contract or path with one representative input plus its boundaries. Each case should add coverage beyond existing tests.

Keep regression coverage for failures that runtime inputs can still reach. Remove it when a type, schema or deleted path makes the failure impossible, including for untyped requests and persisted data.

## Example

For example, if page size accepts integers from 1 to 100, testing 20, 30 and 40 exercises the same path. Keep one ordinary value and cover 0, 1, 100 and 101 to pin both boundaries. Keep a separate malformed-input case if parsing takes a different path.

For example, a retry sends a receipt to the wrong address. `expect(send).toHaveBeenCalledOnce()` passes both before and after the fix. An assertion on the recipient and receipt catches the wrong address.

Use distinct buyer and billing addresses in the fixture so the old behavior fails. Checking that the old address helper disappeared would not catch the bug.

For a UI regression, exercise the interaction that triggered the bug and assert the visible result. For example, if a panel fails to open on the first click, a story that starts expanded still passes with the bug. Start collapsed, click Expand once, and assert that the details appear. A focused story can do this without replaying login or navigation.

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

Static documentation stories need not prove a fix.
