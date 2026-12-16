---
area: Topic
globs: ["example/**/*.ts"]
applies_when: Describe the behavior or decision that makes this rule relevant.
keywords:
  - "example-topic"
lint: {"@repo/example-rule": "partial"}
---

## Rule

State the expected behavior or structure of the finished work, not the process for checking it.

## Guidance

Explain the expected outcome and why it matters, including any relevant constraints or reference tables.

## Example

### Invalid

```ts
const replaceWithInvalidCode = true;
```

### Valid

```ts
const replaceWithRelevantCode = true;
```

## When this does not apply

Describe the boundary or state that there are no exceptions.
