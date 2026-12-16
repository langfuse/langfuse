---
area: Components and state
globs: ["web/**/*.ts{,x}", "**/*.css"]
applies_when: A selector styles descendants that may be rendered by a different component.
keywords:
  - "[&_"
  - "[&>"
  - "**:"
  - "descendant selector"
---

## Rule

Flag CSS selectors that cross component boundaries to style another component's descendants, regardless of the target: tags, classes, roles, data attributes, or other selectors.

## Guidance

A toolbar needs a smaller Refresh button. Both `.toolbar button` and `[&_button]:h-6` also resize buttons inside a nested date picker. Replace the parent selector with `<Button size="compact">Refresh</Button>` on the intended action. The picker keeps its own sizing.

This includes plain CSS descendant and child combinators (`.parent .child`, `.parent > button`) and Tailwind descendant/child variants (`[&_button]:…`, `[&_.child]:…`, `[&_[data-state=active]]:…`, `[&_[role=tab]]:…`, `[&>span]:…`, `*:…`, `**:…`). For our own components, add or use component variants instead of reaching into their markup from outside. Allow cross-component selectors only when integrating with external libraries that offer no other styling option. Self-contained selectors styling markup owned by the same component are allowed, such as a `MarkdownRenderer` styling its rendered paragraphs with `> p`.

## When this does not apply

Owned markup and external libraries without styling APIs are exempt.
