---
globs: ["web/**/*.ts{,x}"]
applies_when: A test is added for a frontend component or client-side helper.
---

## Rule

Test components only through Storybook. Use `.clienttest.ts` for frontend unit tests, not in-source tests. Keep backend and worker conventions.

## Example

For example, a filter picker decodes a URL and highlights the matching option. Test `decodeFilter` with malformed input in `decodeFilter.clienttest.ts`. Put the interaction that selects an option and checks its visible label in `FilterPicker.stories.tsx`, not in a component unit test or an inline test inside the decoder.

## When this does not apply

Backend and worker tests follow their own conventions.
