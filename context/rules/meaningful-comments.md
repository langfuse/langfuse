---
area: Control flow and files
globs: ["**/*"]
applies_when: A comment is added or edited.
---

## Rule

Comments must add information beyond the name. Keep them terse, without commentary or speculation.

## Guidance

Replace `// Flush the batch` with the reason the order matters.

## Example

### Invalid

```ts
// Flush the batch.
await flushBatch();
await acknowledgeBatch();
```

### Valid

```ts
// Acknowledging first can lose events if the worker exits mid-write.
await flushBatch();
await acknowledgeBatch();
```

## When this does not apply

Remove comments that only repeat the function name.
