---
area: Control flow and files
globs: ["**/*"]
applies_when: Documentation or a code comment refers to a file or symbol.
---

## Rule

Avoid file paths in Markdown and code comments. Refer to the relevant concept or symbol when possible; use just the filename if a file reference is needed. Include a path only when necessary to disambiguate or make an instruction work.

## Guidance

Instead of “See `web/src/features/traces/filters/parseTraceFilter.ts` for escaping rules”, write “See `parseTraceFilter` for escaping rules.” Moving the parser no longer invalidates the comment.

## When this does not apply

Include paths to disambiguate files or make commands runnable.
