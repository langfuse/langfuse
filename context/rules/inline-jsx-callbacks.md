---
globs: ["web/**/*.ts{,x}"]
applies_when: JSX contains inline functions or callbacks extracted from markup.
---

## Rule

Prefer short inline JSX callbacks when contextual inference avoids restating complex parameter or return types. Extract callbacks that obscure the JSX structure into named functions.

## Example

For example, `<Row onSelect={() => selectTrace(trace.id)} />` can stay inline. If selection also validates access, saves a draft and handles navigation failures, move that sequence into `handleSelect` and render `<Row onSelect={handleSelect} />`. The surrounding JSX still shows the row structure at a glance.

## When this does not apply

Keep short contextually typed callbacks inline.
