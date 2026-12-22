---
globs: ["web/**/*.ts{,x}"]
applies_when: A component defines public props, variants or caller-rendered content.
---

## Rule

Expose only options callers are encouraged to use. Encode which props belong together so unsupported combinations fail type checking.

When a component owns part of its presentation, accept structured content through typed props and render the markup inside the component.

## Example

For example, a public `StackedBarChart` can select a layout in its shared internal chart implementation. Callers choose the named component rather than coordinating several layout flags.

Keep variants together when they change only presentation, such as compact card spacing. A card that replaces its heading with a form and adds Save and Cancel actions can be a separate component, even if it repeats a little markup.

For example, only entity rows in a switcher can be selected. Putting `selected` on every menu item invites callers to use it on ordinary actions. Restrict it to the entity branch.

For example, a summary card owns its heading markup and styling. Accept the title as text so callers don't choose the heading level, font and spacing at each call site.

An appearance flag represents an intentional, supported variation. When all callers should share the new appearance, the component and its callers use the new default without a compatibility flag.

### Invalid

```tsx
type MenuItem = {
  type: "action" | "entity";
  title: string;
  selected?: boolean;
};

<SummaryCard title={<h3 className="mb-2 font-bold">Recent traces</h3>} />;
```

### Valid

```tsx
type MenuItem =
  | { type: "action"; title: string; selected?: never }
  | { type: "entity"; title: string; selected?: boolean };

<SummaryCard title="Recent traces" />;
```

## When this does not apply

Independent options that work in every combination need no discriminated union. A tooltip can support a keyboard shortcut regardless of its placement.

Use `children` and slots when callers intentionally own the content. For example, `InputControl` can style a caller-supplied control through a slot, and a headless component can delegate markup through a render prop. When rich content needs a distinct API, a separate component can expose it: for example, `CustomTooltip` can accept rich content while `Tooltip` keeps a plain label.
