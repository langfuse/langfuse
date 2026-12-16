---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A change introduces a control, exposes styling props or imports a raw primitive.
keywords:
  - "className"
  - "design system variant"
  - "@radix-ui/"
  - "cmdk"
lint: {"@repo/no-style-props": "partial", "tailwindcss/no-custom-classname": "related"}
---

## Rule

Keep reusable, feature-independent UI primitives in `web/src/components/design-system/`. Use their public APIs in features. Expose supported variants rather than arbitrary `className` or `style` props.

## Guidance

Share styling through internal components rather than exported class strings. For example, `InputControl` owns borders and focus treatment for several inputs. Feature code uses the public inputs. Leave [surrounding layout](component-layout-ownership.md) to the parent.

Three dense tables shrink a button with `className="h-6 px-2"`. Add a compact size to the design-system button and use `<Button size="compact">Retry</Button>` in each table. The button now defines padding and icon spacing together. Use the design-system `Tooltip` for its hint instead of importing Radix directly.

## When this does not apply

Keep [feature-specific components](feature-colocation.md) with their feature. For example, the button owns compact spacing, while the feature owns the retry action and surrounding layout.

Feature code may import raw primitives such as `@radix-ui/*` or cmdk only when the design system has no suitable option.
