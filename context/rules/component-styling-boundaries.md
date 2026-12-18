---
globs: ["web/**/*.ts{,x}", "**/*.css"]
applies_when: A component exposes style overrides or a selector styles another component.
---

## Rule

Expose supported styling variants rather than arbitrary `className` or `style` props. Do not bypass those variants by merging caller-supplied styles or targeting another component’s descendants with selectors.

## Example

Combining internal classes for supported states is fine. Merging an arbitrary caller string with the component’s defaults gives every caller a way to bypass its variants.

Share styling through internal components instead of exported class strings. For example, `InputControl` owns borders and focus treatment for several inputs. The parent still owns [surrounding layout](component-layout-ownership.md).

For example, a toolbar needs a smaller Refresh button. Both `.toolbar button` and `[&_button]:h-6` also resize buttons inside a nested date picker. Replace the parent selector with `<Button size="compact">Refresh</Button>` on the intended action. The picker keeps its own sizing.

This includes plain CSS descendant and child combinators (`.parent .child`, `.parent > button`) and Tailwind descendant/child variants (`[&_button]:…`, `[&_.child]:…`, `[&_[data-state=active]]:…`, `[&_[role=tab]]:…`, `[&>span]:…`, `*:…`, `**:…`). For our own components, add or use component variants instead of reaching into their markup from outside. Allow cross-component selectors only when integrating with external libraries that offer no other styling option. Self-contained selectors styling markup owned by the same component are allowed, such as a `MarkdownRenderer` styling its rendered paragraphs with `> p`.

### Invalid

```tsx
function Toolbar() {
  return (
    <div className="flex gap-2 [&_button]:h-6">
      <Button className="px-2">Refresh</Button>
      <DateRangePicker />
    </div>
  );
}
```

### Valid

```tsx
function Toolbar() {
  return (
    <div className="flex gap-2">
      <Button size="compact">Refresh</Button>
      <DateRangePicker />
    </div>
  );
}
```

## When this does not apply

Owned markup and external libraries without styling APIs are exempt.
