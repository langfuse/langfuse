---
area: Control flow and files
globs: ["**/*"]
applies_when: A conditional is added inside existing branches.
keywords:
  - "guard clause"
  - "early return"
lint: {"no-nested-ternary": "related"}
---

## Rule

Replace conditionals deeper than two levels with early returns.

## Guidance

When enqueueing is the final action in a function, return early for each case that does nothing.

## Example

### Invalid

```ts
if (job) {
  if (job.ready) {
    if (!job.cancelled) enqueue(job);
  }
}
```

### Valid

```ts
if (!job) return;
if (!job.ready) return;
if (job.cancelled) return;
enqueue(job);
```

## When this does not apply

Two levels alone do not require extraction.
