---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component gains a public prop, variant or combination of options.
keywords:
  - "discriminated union"
  - "optional props"
  - "configuration flags"
---

## Rule

Expose only options callers are encouraged to use. Encode which props belong together so unsupported combinations fail type checking.

## Guidance

Only entity rows in a switcher can be selected. Putting `selected` on every menu item invites callers to use it on ordinary actions. Restrict it to the entity branch.

An appearance flag represents an intentional, supported variation. When all callers should share the new appearance, the component and its callers use the new default without a compatibility flag.

## Example

### Invalid

```ts
type MenuItem = {
  type: "action" | "entity";
  title: string;
  selected?: boolean;
};
```

### Valid

```ts
type MenuItem =
  | { type: "action"; title: string; selected?: never }
  | { type: "entity"; title: string; selected?: boolean };
```

## When this does not apply

Independent options that work in every combination need no discriminated union. A tooltip can support a keyboard shortcut regardless of its placement.
