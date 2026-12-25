---
globs: ["web/**/*.ts{,x}"]
applies_when: A test is added for a frontend component or client-side helper.
---

## Rule

Test components only through Storybook. Use `*.unit.test.ts` for pure helpers and `*.clienttest.ts(x)` for tests that need the DOM or app setup. Keep tests in separate files and use `vitest` imports so both Bun and Vitest can run them.

## Example

Test malformed URLs in `decodeFilter.unit.test.ts` and option selection in `FilterPicker.stories.tsx`.

## When this does not apply

Backend and worker tests follow their own conventions.
