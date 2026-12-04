---
name: cursor-agents-workflow
description: |
  Use when a Cursor agent opens a Langfuse PR, asks a human to test, posts
  proof of work on the PR, or writes the final what-to-doubt comment.
---

# Cursor agents workflow

Branch names, approval gates, and bot review threads live in `git-workflow`.

## Pull requests

- `claude-review-maintainer-prs.yml` posts `@claude review` when a non-draft same-repo PR from a write-access user is opened or marked ready, so a draft skips Claude review. Never post that comment yourself.
- Cursor Cloud PRs are opened as the Langfuse user who launched the agent.

## Human testing

Default message shape (use `langfuse-previews` for the URL and `seed-test-data` for the seed; no logs, file lists, or narrative unless asked):

```text
TL;DR: Empty observation costs now show a dash instead of $0.00.

Test this: https://pr-123.preview.langfuse.com/project/<id>/traces
1. Open any trace with a generation that has no cost.
2. Confirm the cost cell is "–", not "$0.00".

Data: demo project is enough.
Sandbox: same path on http://localhost:3000 after the cloud stack is up.
```

## Proof of work on the PR

Reviewers look at GitHub, not Cursor chat. For user-visible changes, embed screenshots or short videos in the PR body with HTML tags and absolute local paths; the PR tool uploads them and rewrites them to public URLs. Use width-only sizing and never commit artifacts. Docs-only or non-visual changes skip proof.

```html
<img src="/opt/cursor/artifacts/cost_cell_dash.png" alt="Cost cell shows a dash" />
<video src="/opt/cursor/artifacts/cost_cell_dash.mp4" controls></video>
```

## What to doubt

Post this only when GitHub attributes the comment to Cursor; Claude Code and other tools that comment as the user skip it (they still embed proof in the PR body).

When the PR is ready for a human, post one last comment: proof first when user-visible, then two to five bullets on risky or curious parts, including every bot finding you skipped. No praise, file lists, or "LGTM".

```text
Proof of work
<img src="/opt/cursor/artifacts/cost_cell_dash.png" alt="Cost cell shows a dash" />

What to doubt in review
- I reused the existing cache key; check it cannot collide across projects.
- I skipped Greptile's unused-import note — that import is used in the
  worker. Tell me if that's wrong.
```
