---
globs: ["web/**/*.tsx", "web/**/*.css"]
applies_when: A reusable component sets outer spacing, width constraints or its position among siblings.
---

## Rule

The parent owns the layout between components: gaps, alignment, placement and available width. A reusable component owns the layout inside its box: padding, borders, focus treatment and spacing between its own elements. Its root does not set margins or a width chosen for a particular placement.

## Example

For example, a toolbar needs a 13-rem search field and a gap before the filter button. The toolbar sets both. The search input fills the space it is given, so the same input can span a full-width form without an override.

### Invalid

```tsx
function SearchInput() {
  return <input aria-label="Search" className="mr-3 w-52 px-2" />;
}

<div className="flex">
  <SearchInput />
  <FilterButton />
</div>
```

### Valid

```tsx
function SearchInput() {
  return <input aria-label="Search" className="w-full px-2" />;
}

<div className="flex gap-3">
  <div className="w-52">
    <SearchInput />
  </div>
  <FilterButton />
</div>
```

## When this does not apply

Intrinsic sizes and supported size variants, such as an avatar’s diameter, belong to the component. The parent still owns its placement and the gap to adjacent content.
