---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: Feature code introduces a control, imports a raw primitive or customizes styling.
keywords:
  - "className"
  - "design system variant"
  - "@radix-ui/"
  - "cmdk"
lint: {"@repo/no-style-props": "partial", "tailwindcss/no-custom-classname": "related"}
---

## Rule

Keep reusable, feature-independent UI primitives and their variants in `web/src/components/design-system/`. Use those primitives in features and add variants instead of overriding styles with custom `className` values.

## Guidance

Three dense tables shrink a button with `className="h-6 px-2"`. Add a compact size to the design-system button and use `<Button size="compact">Retry</Button>` in each table. The button now defines padding and icon spacing together. Use the design-system `Tooltip` for its hint instead of importing Radix directly.

## When this does not apply

Keep [feature-specific components](feature-colocation.md) with their feature. For example, the button owns compact spacing, while the feature owns the retry action and surrounding layout.

Feature code may import raw primitives such as `@radix-ui/*` or cmdk only when the design system has no suitable option.
