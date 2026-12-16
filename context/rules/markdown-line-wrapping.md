---
area: Control flow and files
globs: ["**/*.md", "**/*.mdx"]
applies_when: Markdown prose or list items are added or reformatted.
keywords:
  - "hard wrap"
  - "soft wrap"
---

## Rule

In Markdown files only, do not hard-wrap prose paragraphs or list items; rely on editor soft wrapping. Preserve line breaks required by Markdown syntax. This rule does not apply to code comments or code blocks.

## Guidance

A line break inserted only to fit a column limit creates extra source lines. Keep each list item on one line.

## Example

### Invalid

```markdown
- Select a project and then choose
  the time range for the export.
```

### Valid

```markdown
- Select a project and then choose the time range for the export.
```

## When this does not apply

Preserve syntax breaks, code blocks and code comments.
