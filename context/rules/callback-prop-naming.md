---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component declares or renames a callback prop for an action.
keywords:
  - "onBefore"
  - "onAfter"
  - "onExpand"
  - "onCopy"
---

## Rule

Use `onBefore<Action>` or `onAfter<Action>` for callback props that notify callers about a component-owned action. Reserve `on<Action>` for actions delegated to the caller.

## Guidance

`CopyButton` owns the clipboard write. Its props should tell callers whether they can observe the start or completion of the copy without reading the implementation.

## Example

### Invalid

```ts
type CopyButtonProps = {
  value: string;
  onCopy?: () => void;
};
```

### Valid

```ts
type CopyButtonProps = {
  value: string;
  onAfterCopy?: () => void;
};
```

## When this does not apply

Use `onCopy` when the caller performs the copy.
