---
area: Topic
globs: ["example/**/*.ts"]
applies_when: Describe the behavior or decision that makes this rule relevant.
keywords:
  - "example-topic"
lint: {"@repo/example-rule": "partial"}
---

## Rule

State the requirement briefly.

## Guidance

Explain how to apply the rule, including any decision criteria or reference tables.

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
