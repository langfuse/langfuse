---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: Navigation changes routes, query parameters or persisted user settings.
keywords:
  - "useRouter"
  - "router.push"
  - "localStorage"
  - "sessionStorage"
  - "searchParams"
lint: {"@repo/no-location-navigation": "partial", "nextjs/no-html-link-for-pages": "partial"}
---

## Rule

Use the router for navigation. Preserve existing URL state and local/session storage settings.

## Guidance

A user opens a trace from `?project=p1&range=7d&page=3`. Replacing the query with `?trace=t9` loses the table context. Use the router to merge `trace=t9` into the existing query. Closing the trace should remove only `trace`, restore page 3 and keep the saved column preferences.

## When this does not apply

An explicit reset may clear selected settings.
