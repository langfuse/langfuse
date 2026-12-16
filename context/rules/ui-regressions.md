---
area: Tests
globs: ["web/**/*.ts{,x}"]
applies_when: A Storybook story covers a UI regression.
keywords:
  - "play:"
  - "userEvent"
  - "within("
  - "Storybook"
lint: {"@repo/storybook-play-no-implementation-detail-assertions": "related", "storybook/await-interactions": "related"}
---

## Rule

A UI regression story reproduces the triggering interaction and asserts the observable result. Keep it focused on the affected component rather than a mock-heavy application walkthrough.

## Guidance

A collapsed panel fails to open on the first click. A story initialized with `expanded=true` passes even with the bug. Start collapsed, activate Expand once in the story’s play function and assert that the details become visible. Avoid replaying login and navigation to reach the panel.

## When this does not apply

Static documentation examples need not prove a fix.
