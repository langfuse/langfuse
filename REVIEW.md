# Code review

Review new or worsened code. Do not require unrelated legacy cleanup. New violations of team rules must be fixed before merge, even without a bug. Exceptions need explicit human approval.

A technical review or accepted convention exception does not replace [protected-branch approval](.agents/skills/git-workflow/references/protected-branches.md). Verify the latest-commit Bugbot/approver path or teammate approval and required human review of sensitive paths and public fork PRs before declaring merge readiness.

## Team rules

Follow the [context guide](context/README.md) to select and apply all relevant [team rules](context/rules/). Report unavailable rules.

- Flag unrelated side fixes bundled into the PR.
- When flagging complexity, show a simpler alternative that meets the same requirements.
- Ask for additional tests only when a specific behavior change is untested. Request one focused test of that behavior.
- When flagging duplicate tests, identify which case to keep.
- Before flagging avoidable effects or state synchronization, name the action, selector or function that preserves timing, updates and cleanup.
- New raw-SQL ClickHouse reads or legacy query-builder imports require explicit human approval.

### User feedback

Follow the [error and success feedback guidelines](web/docs/error-feedback.md). Prefer inline feedback over toasts, suppress global error toasts for failures handled inline, and remove unused `toastOperations.ts` entries when dropping a toast.

For example, when saving a project name returns a conflict, show “A project with this name already exists” beside the input without also showing a global toast. Leave unexpected failures visible. Background operations without an inline surface may still need a toast.

### Performance verification

Compare the PR base and changed code under equivalent, representative loads. Keep data, filters, cache state and concurrency comparable. Assess new queries against documented budgets. Do not invent budgets or results. Missing measurements require verification before merge; report them as open checks rather than claiming safety or regression.

- **ClickHouse:** Follow `clickhouse-best-practices`. Check the schema and query plan. Measure runtime, rows and bytes read, and peak memory at representative volumes and cardinalities for typical and broadest supported filters. Tiny fixtures or cached results alone cannot establish performance.
- **Ingestion:** Changes must not worsen throughput, end-to-end latency or resource cost per event, including downstream jobs and writes. Check batching, concurrency and backpressure. Compare completed events per second, queue growth, tail latency, CPU, memory and I/O as relevant.

## References

Read the applicable `AGENTS.md` files and references below. Report unavailable references. This file overrides conflicting guidance for reviews.

- `backend-dev-guidelines` skill
- `security-review` skill: auth, RBAC, tenant isolation, outbound requests, secrets, and telemetry
- `clickhouse-best-practices` skill
- `react-component-guidelines` skill and the design system README
- `frontend-large-feature-architecture` skill
- `storybook` skill
- `ARCHITECTURE_PRINCIPLES.md`

Use their technical rules, not their implementation or handoff workflows.

## Findings

- **Defect:** verified correctness, security, or performance problem, or harmful design with a concrete consequence. State impact and urgency from the evidence.
- **Convention:** new violation of an applicable team rule. State the rule and offending code; do not imply runtime harm without separate evidence.
- Defects and Convention findings require a fix before merge unless a human explicitly accepts them. Their shared merge requirement does not imply equal severity. Identify the category in each finding's title.
- **Nit:** useful but optional improvement beyond team rules. At most two.
- Omit preferences, speculation, duplicates, and mechanical failures reported by CI.

Before reporting, compare with the PR base and read callers, safeguards, and tests. Look for evidence that disproves the finding. Bugs need a reachable trigger and consequence, supported by code, a reproducer, test, or execution trace. Rule violations need the rule and offending code. State assumptions; separate measurements from estimates. Unresolved risks belong in verification questions, not assertions or Nits.

Put correctness, security, and performance risks first, ordered by impact and recoverability, then rule violations. Report serious pre-existing bugs separately; they do not block this PR. Prefer local fixes over redesigns.

Give each finding a short title, precise location, evidence, and fix or next check. Group repeated causes or rule violations. Report every Defect and Convention finding. Review generated code and dependency changes for bugs; fix their source.

On re-review, verify fixes and report newly verified Defect and Convention findings. Do not repeat resolved feedback or add Nits. End with unresolved questions and checks actually run. Say when there are no findings; do not claim that proves safety.
