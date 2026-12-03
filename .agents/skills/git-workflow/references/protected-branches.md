# Protected branches and PR approval

This is the organization baseline across Langfuse repositories; a repository's active rules can be stricter, so inspect them before merging. Task authorization and GitHub approval are separate: permission to implement or open a PR never authorizes approving, merging, or bypassing protection.

## Default branch

- Every default-branch change goes through a PR, including docs, generated updates, version bumps, and agent reports. Scope any permitted history rewrite to your unprotected task branch.
- Merge needs approval plus the required checks. Passing tests, resolved threads, or an authorized task do not supply approval.

## Approval paths

- When Bugbot's review of the **latest commit** is clean, the separate approver bot can approve. Verify both the fresh clean review and the actual approval; silence, an old review, or another reviewer's clean report is not enough.
- If Bugbot finds issues, fix them and wait for review of the new head, or ask a teammate to review and approve. Resolving a finding replaces neither path.
- Sensitive paths, including CI workflows and `CODEOWNERS`, always need a person; check the active configuration for other protected paths and required teams.
- In public repositories, a fork PR needs a maintainer's approval first; the bot then adds the second. A fork PR is never eligible for bot-only approval.
- After every push, re-check the head SHA, review freshness, approvals, required checks, and unresolved threads. Do not infer approval from an earlier mergeable state.
- Use the repository's configured reviewer identities; do not invent a required status-check name. Claude, Greptile, Codex, and other technical reviews do not replace these paths, and thread resolution never waives a required human approval.

## Read the current state

```bash
gh api "repos/$REPO/rulesets"
gh pr view "$PR" --repo "$REPO" --json headRefOid,isCrossRepository,baseRefName,reviewDecision,reviewRequests,mergeStateStatus
gh pr checks "$PR" --repo "$REPO"
gh api --paginate "repos/$REPO/pulls/$PR/reviews" --jq '.[] | {user: .user.login, state, commit_id, submitted_at}'
```

Also read the applicable ruleset details, changed paths, and Bugbot results. Inherited organization rules and the approver bot's path and fork policies may not appear in a local `CODEOWNERS` file or a review-count summary. If evidence is inaccessible, report the missing gate and ask the responsible human; do not declare the PR ready to merge.

## Automation identities

- Robot **user accounts** cannot bypass the PR requirement. A PAT or an existing secret name does not establish an exception.
- Automation that needs direct protected-branch writes must migrate, with Security, to a GitHub App installed only on the repositories it needs; rely on direct writes only after the App's exception is configured for that repository and operation.
- Default new publishers to a task branch and PR, with write credentials in a deterministic publisher outside the LLM step (narrow, short-lived App credentials where available). A branch publisher needs no bypass.
- Request policy changes through Security's configuration process. Never weaken rules, expand App installations, substitute a personal token, or add an alternate push path to unblock a job.

## Urgent escalation

For an urgent change that cannot get approval, the responsible human can request temporary repository admin access through ConductorOne (approved, logged, expiring), which lets them merge past the approval rule, or contact Security.

An agent reports the concrete blocker and hands over this route. Never request elevated access, admin-merge, change protection, or use bypass credentials autonomously.

## Releases and other protected refs

Read a release or publishing command before running it: a version commit pushed to `main` is a default-branch change even when a release tool pushes it. Release branches, tags, and `production` have their own rules; inspect them rather than assuming the default-branch baseline blocks or exempts them. Assess a workflow that reads `main` and writes `production` against the destination's rules and approved identity.
