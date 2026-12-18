# Team rules

Each file in [rules](rules/) describes one team convention. State what must be true of the finished code, tests or documentation. Keep process instructions out of every section. For example, write “Every project query is scoped to the authorized tenant” rather than “Check tenant isolation.”

Use the frontmatter to find relevant rules:

```yaml
globs: ["web/**/*.ts{,x}"]
applies_when: A component exposes props that let callers control behavior the component should own.
```

- `globs` selects candidates when any repository-relative path matches any pattern. Use `/` between directories, `*` within a path segment, `**` for zero or more directories and `**/*` for all files.
  - Expand brace alternatives before matching: `web/**/*.ts{,x}` matches both `.ts` and `.tsx`. The empty alternative means no suffix. `?` matches exactly one character.
- `applies_when` describes the behavior or decision that makes the rule relevant. Use it to decide which rules to read in full.

Consider downstream effects beyond matched files. Read sections in order:

1. **Rule** — state the convention briefly.
2. **Example** (optional) — illustrate the rule with prose, a table or a code comparison. Introduce named components as examples so their names do not read as requirements. If you include code snippets, put any explanation first and show the same scenario under `### Invalid` and `### Valid`, each with one language-tagged fenced snippet.
3. **When this does not apply** — describe exceptions and boundaries.

Copy [the template](rules/_TEMPLATE.md) to a descriptive kebab-case Markdown filename. Replace every placeholder or omit the optional Example section. Keep the fields and headings in order. Use a single-line JSON array for `globs` and one plain-text line for `applies_when`.

Run `python3 context/check-rules.py` from the repository root to run the same check as CI.
