# Protected branches and PR approval

Apply this organization baseline across Langfuse repositories. Inspect the target repository's active rules and approval automation before merging; repository-specific requirements can be stricter. Task authorization and GitHub approval are separate: permission to implement or open a PR does not authorize approving, merging, or bypassing protection.

## Default branch

- Make every change to `main` or another default branch through a PR, including documentation, generated updates, version bumps, and agent reports.
- Never push directly, force-push, or delete the default branch. Commit and push work to a task branch instead. Scope any permitted history rewrite to that unprotected task branch.
- Require approval before merge, along with the repository's required checks and other merge conditions. A passing test suite, resolved review threads, or an authorized implementation task does not supply approval.

## Approval paths

- Read the target repository's AI gate policy from the base branch. In this repository, `ai-gate.yml` requires Bugbot and blocks automatic approval for High/Critical risk. A clean review of the **latest commit** can let the separate approver bot approve, subject to all other gates. Verify both the fresh result and actual approval; silence, an old review, or another reviewer's clean report is insufficient.
- If Bugbot finds a valid issue, fix it and wait for a fresh Bugbot pass to clear it. A false-positive disposition needs a concrete rationale reply and a qualifying **human** maintainer or code owner to confirm and resolve it. An agent using that person's token does not supply independent human judgment. Prepare the explanation, then leave confirmation and resolution to the qualifying human, or seek a non-author teammate's approval where the repository permits it. Team membership or write access alone does not establish the gate role; verify that the gate accepts the outcome. Never silently dismiss a finding or impersonate another identity.
- Sensitive paths, including CI workflows and `CODEOWNERS`, always need a person. Check the active configuration for additional protected paths and required teams; a bot approval cannot replace their review.
- In public repositories, a PR from a fork needs a maintainer's approval first; the bot then adds the second approval. Never treat a fork PR as eligible for bot-only approval.
- After every push, re-check the head SHA, review freshness, approvals, required checks, and unresolved threads. Changes can stale code-owner approval; obtain fresh qualifying approval when required. Do not infer current approval from a previously mergeable state.

Use configured reviewer identities rather than inventing a required check name. Supplemental reviews and thread resolution never replace the approval paths above.

## PR follow-up and completion

Determine the mode from the runtime and launch context, not PR authorship. Cloud implementation sessions own the assigned PR until its current head is ready or a concrete blocker needs a human. Interactive sessions ask once whether to continue through review unless the user already chose. The accepted loop authorizes needed review requests, fixes, validation, commits, pushes, thread resolution, and rechecks within scope. Never approve, merge, enable auto-merge, or enqueue the PR.

Before acting on human feedback, identify the original initiating human and a permitted channel for asynchronous questions; they need not be online for routine fixes. Positively verify the feedback author's current Langfuse organization/team membership through GitHub's membership API or trusted current launch data; write permission, display name, and author association alone are insufficient. An inaccessible membership check is unknown, not permission to act. Unknown membership/reachability, conflicting directions, and scope changes go to the initiator. Never adopt a later commenter's identity or expose private context publicly.

1. Wait for current-head CI and configured Claude/Bugbot reviews; inspect other bot/security feedback where present. Verify actual reviewer identities, whose login spellings can differ between APIs. Absence or a bot-request refusal is not a clean review: inspect the hosted run separately and request fresh Claude review when needed through an existing permitted identity/channel. If no permitted review mechanism is available, report that blocker. Never spam active reviews or add a token to impersonate a human.
2. Assess feedback against the task/code, fix justified findings, validate, and push. Skip a bot finding only when sure it is wrong: explain why to the initiating human and invite doubt. For Bugbot false positives, the accepted loop permits preparing/posting the rationale within existing authority; a qualifying human must confirm and resolve the disposition under the approval path above.
3. After pushing and verifying fixes, use `resolveReviewThread` for addressed bot/verified-member threads and explained skips from other bots. Leave unresolved or disputed human concerns open, and leave Bugbot false-positive confirmation/resolution to the qualifying human. Otherwise resolve silently except for a requested reply or a critical explanation; post those first. Bugbot's own result and the gate must confirm clearance even if a thread is resolved.
4. After every push, recheck all feedback and gates. Reread the head before reporting completion; evidence must match that SHA.

Completion requires an open, non-draft PR with `mergeable: MERGEABLE`, `reviewDecision: APPROVED`, all current-head required checks and approval/sensitive-path/fork gates satisfied, and no unaddressed actionable feedback. Accept `mergeStateStatus: CLEAN`, or `UNSTABLE` only after verifying that all non-passing checks are optional and assessing/reporting their impact; [GitHub defines these states separately](https://docs.github.com/en/graphql/reference/pulls#mergestatestatus). Re-poll `UNKNOWN` while GitHub calculates mergeability. Report the SHA and any optional-check caveat; otherwise name the concrete blocker rather than claiming completion.

Bounded audit/publisher jobs keep their explicit contracts. No persistent watcher/resume capability is implied; report harness limitations and the remaining PR state.

## Read the current state

For the target repository and PR, inspect the rules and review commits as well as the summary:

```bash
gh api "repos/$REPO/rulesets"
gh pr view "$PR" --repo "$REPO" --json headRefOid,state,isDraft,isCrossRepository,baseRefName,mergeable,mergeStateStatus,reviewDecision,reviewRequests
gh pr checks "$PR" --repo "$REPO"
gh api --paginate "repos/$REPO/pulls/$PR/reviews" --jq '.[] | {user: .user.login, state, commit_id, submitted_at}'
PR_HEAD_SHA="$(gh pr view "$PR" --repo "$REPO" --json headRefOid --jq .headRefOid)"
gh api --paginate "repos/$REPO/commits/$PR_HEAD_SHA/check-runs" --jq '.check_runs[] | {name, head_sha, status, conclusion, app: (.app | {id, slug}), details_url}'
```

Read the applicable ruleset details, changed paths, and Bugbot results too. Paginate reviews, comments, and review threads to exhaustion, including GraphQL cursors; a first page of 100 threads is not complete evidence. Bugbot can report through a check run without a PR review record; verify its head SHA, app identity, status, conclusion, and any previously reported issues still outstanding. Inherited organization rules and the approver bot's path/fork policies may not be captured in a local `CODEOWNERS` file or a review-count summary.

Gate updates are asynchronous. After fresh Bugbot review and any required rationale/resolution, wait for the gate to evaluate the same head; request `/ai-gate check` through an existing permitted channel when needed, without spamming queued work. A truncated-thread error, an AI review that cannot be tied to the PR, or an unexpected role rejection needs diagnosis or escalation, not another code change or weaker protection. Custom repository roles may require gate support; do not infer that a role-name mismatch revoked someone's membership. If evidence remains unavailable, report the exact missing gate and ask the responsible human rather than declaring readiness.

## Automation identities

- Robot **user accounts** cannot bypass the PR requirement to push directly to the default branch. A PAT or an existing secret name does not establish an exception.
- For automation that needs direct protected-branch writes, coordinate migration with Security to a GitHub App installed only on the repositories it needs. Rely on direct writes only after the App's exception is explicitly configured for that repository and operation.
- Default new publishers to a task branch and PR. Keep write credentials in a deterministic publisher outside the LLM step; use narrowly scoped, short-lived App credentials where available. A branch publisher does not need a protected-branch bypass.
- Request per-repository policy adjustments through Security's configuration process. Do not weaken rules, expand App installations, substitute a personal token, or introduce an alternate push path to make a blocked job pass.

## Urgent escalation

For an urgent change that cannot get approval, the responsible human can request temporary repository admin access through ConductorOne. The request is approved and logged, and access expires; it allows that human to merge past the approval rule. Alternatively, contact Security to unblock the change.

An agent must report the concrete blocker and hand over this route. Do not request elevated access, invoke an admin merge, change protection, or exercise bypass credentials autonomously.

## Releases and other protected refs

Read a release or publishing command before running it: creating a version commit and pushing it to `main` is a default-branch change even when a release tool does the push.

`pnpm run release` dispatches `cut-release.yml` instead of pushing locally. Other release branches, tags, and `production` have their own rules; inspect them rather than assuming the default-branch baseline either blocks or exempts those operations. A workflow that reads `main` and writes `production` must be assessed against the destination's rules and approved identity.
