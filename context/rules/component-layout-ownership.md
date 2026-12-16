---
area: Components and state
globs: ["web/**/*.tsx", "web/**/*.css"]
applies_when: A reusable component sets outer spacing, width constraints or its position among siblings.
keywords:
  - "root margin"
  - "max-width"
  - "flex spacer"
lint: {"@repo/no-margin-on-root-elements": "partial"}
---

## Rule

Let the parent arrange, space and constrain its children. Keep padding, borders, focus treatment and internal spacing inside the component.

## Guidance

An input with a root margin brings form-specific spacing into every toolbar. Let the input fill the available width, constrain it with a wrapper and set the gap on the parent. Group related actions rather than inserting empty spacer elements.

## Example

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

Controls with intrinsic dimensions, such as icons and avatars, need not fill the available width. Their parent still owns the gap to adjacent content.
