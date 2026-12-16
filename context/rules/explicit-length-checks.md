---
area: Control flow and files
globs: ["**/*"]
applies_when: A condition depends on whether a collection contains items.
keywords:
  - ".length"
lint: {"@repo/no-length-as-boolean": "partial"}
---

## Rule

Compare `.length` explicitly.

## Guidance

An empty list makes the first expression evaluate to `0`, which can appear in the UI. The comparison produces a boolean instead.

For the empty case, use `rows.length === 0` instead of `!rows.length`.

## Example

### Invalid

```tsx
{rows.length && <Results rows={rows} />}
```

### Valid

```tsx
{rows.length > 0 && <Results rows={rows} />}
```

## When this does not apply

Passing a numeric length to a counter needs no comparison.
