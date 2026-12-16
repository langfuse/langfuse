---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: JSX contains inline functions or callbacks extracted from markup.
keywords:
  - "inline handler"
  - "contextual typing"
  - "onClick"
---

## Rule

Allow short inline functions in JSX, including action handlers; prefer them when contextual type inference avoids restating complex parameter or return types. Discourage large inline functions that obscure the JSX structure; extract those into named functions.

## Guidance

Keep `<Row onSelect={() => selectTrace(trace.id)} />` inline. If selection also validates access, saves a draft and handles navigation failures, move that sequence into `handleSelect` and render `<Row onSelect={handleSelect} />`. The surrounding JSX still shows the row structure at a glance.

## When this does not apply

Keep short contextually typed callbacks inline.
