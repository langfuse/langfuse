---
area: Security and performance
globs: ["web/**/*.ts{,x}"]
applies_when: A UI element renders customer data that could enter session replay.
keywords:
  - "ph-no-capture"
  - "JSONView"
  - "session replay"
  - "PostHog"
---

## Rule

Elements containing customer data must use `ph-no-capture` to prevent capture by cloud session replay. Reuse protected renderers such as `JSONView` where appropriate. See `client-telemetry-privacy.md` in the `security-review` skill.

## Guidance

A table protects the expanded JSON payload but repeats the first line of the customer prompt in an unprotected preview. Protect the preview too.

Keep the static “Prompt” label outside the protected span and reuse `JSONView` for the full payload.

## Example

### Invalid

```tsx
<span>{promptPreview}</span>
```

### Valid

```tsx
<span className="ph-no-capture">{promptPreview}</span>
```

## When this does not apply

Static labels without customer data need no marker.
