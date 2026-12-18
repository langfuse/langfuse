---
globs: ["**/*"]
applies_when: A comment is added or edited.
---

## Rule

Comments preserve information a maintainer cannot infer from the code: which assumptions correctness depends on, why a workaround exists, or what would break with an obvious alternative. Put that explanation next to the decision it protects. Omit comments that repeat the code.

## Example

For example, both calls below are clear on their own, but their names don’t explain what would break if someone reversed them.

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

Self-explanatory code needs no comment. When types or assertions can enforce an invariant, use them; a comment can still explain why the invariant matters. For more examples, see [On comments](https://blog.helsing.ai/posts/on-comments/).

Documentation comments can state a caller-facing contract, such as units, ownership or failure behavior, when the signature does not convey it. They do not need to explain implementation decisions.
