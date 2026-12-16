---
area: Architecture
globs: ["**/*"]
applies_when: A function modifies caller-provided data or fills an output buffer.
keywords:
  - "&mut"
  - "in-place mutation"
  - "output buffer"
---

## Rule

Return results instead of mutating inputs by default. In Rust, allow mutation of clearly owned state and explicit `&mut` output buffers or accumulators when it keeps the API clear or avoids unnecessary allocations and copies.

## Guidance

The chart needs chronological rows, but the table must keep the caller’s sort order. Sorting the input changes both views. Sort a copy for the chart.

## Example

### Invalid

```ts
const chartRows = rows.sort(byTime);
```

### Valid

```ts
const chartRows = [...rows].sort(byTime);
```

## When this does not apply

Rust may mutate owned state or explicit output buffers for efficiency or clarity.
