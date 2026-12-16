---
area: Control flow and files
globs: ["**/*"]
applies_when: A switch or the set of variants it handles changes.
keywords:
  - "switch ("
  - "default:"
  - "exhaustiveness"
lint: {"@repo/no-switch-statements": "related", "no-fallthrough": "related"}
---

## Rule

Handle every switch variant explicitly.

## Guidance

A job label uses `default: return "Done"` for every status except `pending`. Adding `failed` silently labels failures as successes. Handle each case explicitly.

In the valid version, `assertNever` accepts only `never`, so adding `cancelled` without a case fails type checking.

## Example

### Invalid

```ts
function label(status: "pending" | "complete" | "failed") {
  switch (status) {
    case "pending": return "Waiting";
    default: return "Done";
  }
}
```

### Valid

```ts
function label(status: "pending" | "complete" | "failed") {
  switch (status) {
    case "pending": return "Waiting";
    case "complete": return "Done";
    case "failed": return "Failed";
    default: return assertNever(status);
  }
}
```

## When this does not apply

A fallback may guard impossible values after all cases.
