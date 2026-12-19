---
globs: ["**/*"]
applies_when: Code branches on a finite set of variants or adds a variant to that set.
---

## Rule

Handle every known variant explicitly. Use an exhaustive match, a total lookup table, or an exhaustiveness check so adding a variant exposes missing handling. Do not let a catch-all silently absorb a new variant.

## Example

For example, a job label can silently treat `failed` as `complete` in either a conditional or a switch. A lookup keyed by the status union and a switch with a `never` check both make adding `cancelled` without a label a type error.

### Invalid

```ts
type JobStatus = "pending" | "complete" | "failed";

function labelWithConditional(status: JobStatus) {
  return status === "pending" ? "Waiting" : "Done";
}

function labelWithSwitch(status: JobStatus) {
  switch (status) {
    case "pending": return "Waiting";
    default: return "Done";
  }
}
```

### Valid

```ts
type JobStatus = "pending" | "complete" | "failed";

const labels: Record<JobStatus, string> = {
  pending: "Waiting",
  complete: "Done",
  failed: "Failed",
};

function labelWithLookup(status: JobStatus) {
  return labels[status];
}

function labelWithSwitch(status: JobStatus): string {
  switch (status) {
    case "pending": return "Waiting";
    case "complete": return "Done";
    case "failed": return "Failed";
    default: {
      const unexpected: never = status;
      throw new Error(`Unexpected job status: ${unexpected}`);
    }
  }
}
```

## When this does not apply

Open-ended inputs can have an explicit unknown case. A fallback may also reject an impossible runtime value after all known variants have been handled.
