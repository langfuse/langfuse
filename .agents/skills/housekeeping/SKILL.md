---
name: housekeeping
description: Use when triaging an engineer's work queue across Linear, Pylon, and GitHub, including assigned, urgent, waiting, or stale issues, support follow-ups, and PR reviews.
---

# Housekeeping

Review live work queues and recommend what the engineer should do next, in chat. A queue review never becomes unsolicited tracker changes. Not for root-cause debugging, implementation, incident response, or roadmap planning unless the user asks to continue from a recommendation.

## Action labels

Every item gets one label and a confidence (`high`, `medium`, `low`, `unknown`). With insufficient evidence, recommend the next inspection step instead of leaving it blank.

- `act-now`: needs attention today.
- `quick-win`: likely under 15 minutes.
- `todo`: pick up within 1–2 weeks.
- `backlog`: real but can wait months.
- `waiting`: the next move is outside the engineer or team.
- `stale-candidate`: likely safe to close or cancel; needs human confirmation.
- `no-action`: nothing beyond monitoring; say why.

## Workflow

1. Identify the current engineer in each system from the connector, CLI, or authenticated API. If a system's identity is unknown, say so and continue with the others.
2. Gather live data; never rely on memory for current queues.
3. Inspect comments, latest activity, linked issues, checks, and review threads when status or ownership is ambiguous.
4. Cluster duplicates and related items before prioritizing.
5. Order by urgency, then quick wins, then cleanup, as a decision table. Use `linear-agent-writes` only for a tracker action the user requests; an explicit request authorizes it without another proposal.

## Linear

Fetch issues assigned to the engineer in `Triage`, `In Progress`, and `Waiting`, active urgent issues relevant to them or their team, and recent comments on waiting, stale, urgent, or ambiguous issues.

- `act-now`: data loss, production regressions, security or privacy risk, billing or cost correctness, repeated customer pain, a blocked teammate or release, or a reporter waiting on the engineer.
- `todo`: bounded fixes with current customer impact.
- `backlog`: lower-impact, product-design, or upstream-dependent work.
- `waiting`: only when the latest evidence puts the next step on the customer, upstream, another team, or an external dependency.
- `stale-candidate`: no recent meaningful activity, no current customer blocker, and apparently superseded, abandoned, solved, or duplicated.

If a triage issue has an obvious low-risk fix, include the quick-fix path and whether to handle it before broader prioritization.

## Pylon

Use a Pylon connector, MCP server, or authenticated API only if already available; never ask for secrets in chat. If unavailable, say so and continue.

Review open issues assigned to the engineer or team, plus urgent or high-priority issues where engineering owns the next step. States: `new` (no team response), `waiting_on_you`, `waiting_on_customer`, `on_hold` (pending external work, often an engineering fix), `closed` (include only if reopened or linked from an active item). Inspect latest customer and internal activity, priority, account, assignee, source, age, and whether linked Linear, GitHub, or Jira issues are open, done, stale, or missing.

- `act-now`: the customer waits on the team, priority is urgent or high, an SLA looks at risk, or a linked engineering issue is done and the customer needs an update.
- `quick-win`: a short reply, clarification request, link repair, or status correction.
- `waiting`: the customer-facing state correctly waits on the customer or an external ticket.
- `todo`: a real engineering follow-up that is not same-day urgent.
- `stale-candidate`: old `waiting_on_customer` or `on_hold` issues with no meaningful activity; never close without human approval.

Keep actions consistent across linked systems: if the Linear issue is done and Pylon is still `on_hold`, recommend a customer update and status change, not more engineering work.

## GitHub

Find open PRs, across relevant org repos, where the engineer or one of their teams is a requested reviewer. Inspect repo, age, author, reviewer source, mergeability, review decision, checks, diff size, unresolved comments and bot findings, and whether failures are code or external noise. Check approval gates (latest-commit Bugbot, fork origin, sensitive paths, required reviews) under the [approval policy](../git-workflow/references/protected-branches.md).

- `quick-win` + `approve`: only for small focused diffs with acceptable checks, no material concerns, and tests or plainly trivial behavior. This recommends a human review action; report remaining approval gates separately and never equate it with permission to merge.
- `quick-win` + `comment`: one narrow author action (rebase, CLA, missing test, cleanup).
- `act-now`: blocked releases, security fixes, production regressions, or the engineer is the bottleneck.
- `todo`: meaningful PRs needing real review soon.
- `stale-candidate`: old, conflicting, duplicate, or superseded PRs.
- `no-action`: blocked on the author, failing CLA, conflicts, unresolved requested changes, or another team's ownership.

## Human gates

Pylon writes (replies, notes, status, assignment, tags, snoozes, closes, external links) and GitHub writes (approvals, comments, requested changes, reviewer changes, closes, merges, labels, branch actions) need explicit confirmation by row ID. If the user says "do the quick ones" without naming rows, show the exact proposed writes first:

| ID | System | Item | Recommended Action | Proposed Write | Confidence | Human Decision |
| --- | --- | --- | --- | --- | --- | --- |

## Output

Sections: `Top Actions`, `Quick Wins`, `Full Queue` (grouped by Linear, Pylon, GitHub), `Decisions Needed`. Per item: system and link, short title, evidence from current data, action, and confidence. Use concrete dates for age and staleness, not "recently".
