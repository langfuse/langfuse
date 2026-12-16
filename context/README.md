# Team rules

Each file in [rules](rules/) describes one team convention. State what must be true of the finished code, tests or documentation. Keep process instructions out of every section. For example, write “Every project query is scoped to the authorized tenant” rather than “Check tenant isolation.”

Use the frontmatter to find relevant rules:

```yaml
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A component exposes props that let callers control behavior the component should own.
keywords:
  - "controlled behavior"
  - "component ownership"
  - "externally managed state"
  - "delegated actions"
```

- `area` groups rules by topic.
- `globs` selects candidates when any repository-relative path matches any pattern. Use `/` between directories, `*` within a path segment, `**` for zero or more directories and `**/*` for all files.
  - Expand brace alternatives before matching: `web/**/*.ts{,x}` matches both `.ts` and `.tsx`. The empty alternative means no suffix. `?` matches exactly one character.
- `applies_when` describes the behavior or decision that makes the rule relevant. Use it to decide which rules to read in full.
- `keywords` is optional. Prioritize candidates with case-insensitive matches in the task description or changed code. Prefer distinctive identifiers and domain phrases. Omit the field if there are no useful signals. A missing keyword does not exclude a rule.
- `lint` is an optional single-line JSON object mapping configured Oxlint rule IDs to coverage. For example, `lint: {"@repo/no-length-as-boolean": "partial"}`.
  - `partial` means the check detects some violations in its configured scope.
  - `related` means the check addresses a neighboring concern without enforcing the convention. For example, discouraging switches does not check exhaustiveness.
  - Check the package configuration for file patterns, exclusions and severity. Neither label guarantees the convention is satisfied. Omit `lint` when no relevant check is known.

Consider downstream effects beyond matched files. Read sections in order:

1. **Rule** — state the convention briefly.
2. **Guidance** (optional) — explain decisions, trade-offs or reference tables.
3. **Example** (optional) — show the same scenario under `### Invalid` and then `### Valid`, each with one language-tagged fenced code snippet. Put explanations in Guidance. Omit the entire section when a code comparison would not clarify the rule.
4. **When this does not apply** — describe exceptions and boundaries.

Copy [the template](rules/_TEMPLATE.md) to a descriptive kebab-case Markdown filename. Replace every placeholder or remove the entire optional section or field. Keep the fields and headings in order. Use one plain-text line each for `area` and `applies_when`, a single-line JSON array for `globs`, and a list of double-quoted strings for `keywords` when present.

Run `python3 context/check-rules.py` from the repository root to run the same check as CI.
