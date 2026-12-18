---
globs: ["web/**/*.ts{,x}"]
applies_when: A change introduces a UI control or imports a design system internal or raw primitive.
---

## Rule

Keep reusable, feature-independent UI primitives in `web/src/components/design-system/`. Feature code uses public design-system components rather than design-system internals or raw primitives.

## Example

For example, plain and searchable inputs can share the internal `InputControl`. A feature imports the public input it needs rather than assembling an input around `InputControl`. For a hint, it uses the public `Tooltip` instead of importing Radix directly.

## When this does not apply

Keep [feature-specific components](file-structure.md) with their feature. For example, a trace retry action composes a shared button, but its retry behavior belongs to the trace feature.

Feature code may import raw primitives such as `@radix-ui/*` or cmdk only when the design system has no suitable option.
