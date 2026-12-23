---
globs: ["web/**/*.ts{,x}"]
applies_when: A component declares or renames a callback prop for an action.
---

## Rule

Use `onBefore<Action>` or `onAfter<Action>` for callback props that notify callers about a component-owned action. Reserve `on<Action>` for actions delegated to the caller.

## Example

### Invalid

```ts
// CopyButton writes to the clipboard itself.
type CopyButtonProps = {
  value: string;
  onCopy?: () => void;
};
```

### Valid

```ts
// CopyButton writes to the clipboard itself.
type CopyButtonProps = {
  value: string;
  onAfterCopy?: () => void;
};
```

## When this does not apply

The `Before` and `After` prefixes apply only to notifications about a component-owned action. A callback prop that delegates the action is named for the action itself.
