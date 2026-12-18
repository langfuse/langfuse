---
globs: ["**/*"]
applies_when: A function modifies caller-provided data or fills an output buffer.
---

## Rule

Return results instead of mutating inputs by default. In Rust, allow mutation of clearly owned state and explicit `&mut` output buffers or accumulators when it keeps the API clear or avoids unnecessary allocations and copies.

## Example

For example, an export needs redacted rows, but the table still displays the original values. Copying only the array leaves both views sharing the same row objects. Return new objects for the rows the export changes.

### Invalid

```ts
function redactRows(rows: ExportRow[]): ExportRow[] {
  return rows.map(row => {
    if (row.private) row.value = "[redacted]";
    return row;
  });
}
```

### Valid

```ts
function redactRows(rows: ExportRow[]): ExportRow[] {
  return rows.map(row => row.private ? { ...row, value: "[redacted]" } : row);
}
```

## When this does not apply

Rust may mutate owned state or explicit output buffers for efficiency or clarity.
