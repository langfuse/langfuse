---
area: Tests
globs: ["web/**/*.ts{,x}"]
applies_when: A story or interaction test is offered as evidence of a UI fix.
keywords:
  - "play:"
  - "userEvent"
  - "within("
  - "Storybook"
lint: {"@repo/storybook-play-no-implementation-detail-assertions": "related", "storybook/await-interactions": "related"}
---

## Rule

Flag brittle, mock-heavy UI click-through tests and Storybook stories that only render the fixed state, with no interaction or assertion, to prove a fix. Do not flag a focused Storybook test of the changed behavior.

## Guidance

A collapsed panel fails to open on the first click. A story initialized with `expanded=true` passes even with the bug. Start collapsed, activate Expand once in the story’s play function and assert that the details become visible. Avoid replaying login and navigation to reach the panel.

## When this does not apply

Static documentation examples need not prove a fix.
