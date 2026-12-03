---
name: code-review
description: Use when reviewing Langfuse code changes rather than implementing them; routes to REVIEW.md, the repo review checklist, and the domain skills that own each rule.
---

# Code review

- Root [`REVIEW.md`](../../../REVIEW.md) owns the team rules, finding
  categories (Defect, Convention, Nit), evidence bar, and output format. Follow
  it.
- Read root and nearest package `AGENTS.md` for the files under review.
- Run [`references/review-checklist.md`](references/review-checklist.md) for
  Langfuse-specific checks that lint and tests do not cover.
- Add the owning skill when the diff touches its area:
  `clickhouse-best-practices` for ClickHouse, `backend-dev-guidelines` for
  backend code, and [`security-review`](../security-review/SKILL.md) (run its
  checklist before signoff) for user-supplied URLs, outbound HTTP, new
  integrations, secrets, RBAC, redirects, read-route shaping, or client
  telemetry.

Keep repo review rules in these files; do not restate them in ad hoc prompts or
tool-specific command files.
