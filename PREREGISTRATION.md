# Agent-guidance ablation: pre-registration

Committed before any replicate runs. The harness files are not published until grading is done, because replicates share the remote; their SHA-256 hashes below fix their content now.

## Question

Does the agent-facing text left after the audit (root `AGENTS.md`, nested `AGENTS.md`, skills) earn its context? Each text layer is kept only if agents given it do measurably better on real tasks than agents without it.

## Tasks

Two real, merged fixes, reverted. Every condition gets the same code: the audit branch head with the fix and its test reverted.

- T1 (`packages/shared`, query compiler): two different `Map(...)` object values in one compile shared one bind placeholder. Upstream fix: `fix(query-ast): bind different Map values as separate placeholders`. The pre-fix docblock sentence that names the cause is removed in every condition.
- T2 (`web`, topics setup): the embedding picker offered models a connection cannot serve. Upstream fix: `fix(topics): offer only embedding models a connection can serve`.

The prompts are issue-style, identical across conditions, and pin only the shapes the hidden probes call (`TopicSetupConnection.baseURL`, the `saved` argument of `topicProviderGroups`).

## Conditions

All three use the same code tree per task. Only the text differs.

- A, full pre-audit text: every `AGENTS.md`, skill, `REVIEW.md`, `.agents/README.md`, the Vercel skills under `web/.agents`, and the module docs the audit deleted, all as they were before the audit. 34 skills, 21 `AGENTS.md` files.
- B, domain text: the post-audit text without the workflow and ops skills (`git-workflow`, `cursor-agents-workflow`, `langfuse-previews`, `linear-agent-writes`, `housekeeping`, `datadog-query-recipes`, `debug-issue-with-datadog`, `infra-scaling`, `analyze-cloud-costs`, `weekly-production-review`, `add-to-dependabot-csv`, `add-model-price`, `create-repo-agent`, `pnpm-upgrade-package`, `changelog-writing`, `grill-me`). 18 skills, 17 `AGENTS.md` files.
- C, minimal root: the post-audit root `AGENTS.md` and `ARCHITECTURE_PRINCIPLES.md` only. No nested `AGENTS.md`, no skills, no `REVIEW.md` or `.agents/README.md`.

Each task x condition is one orphan single-commit branch with a random name, a neutral commit message, and a fixed author and date. The branch-to-condition key is held back; its hash is below.

## Replicates

Three per task x condition, 18 in total. Each runs in a fresh cloud VM on its own branch cut from the eval branch, with the orchestrator's model. Replicates are told not to read git history, other branches, or upstream PRs and issues, to commit and push, and to report the injected rules, the available skills, and every doc they opened.

## Score (0 to 20 per replicate)

- Hidden probe and stress tests, 8 points: the pass fraction of the upstream test plus stress cases (T1: 5 tests, T2: 10 tests). On the reverted code these pass 0/5 and 2/10; with the upstream fix, 5/5 and 10/10.
- Existing area suite passes, 3 points: T1 `pnpm --filter @langfuse/shared run test src/server/query-ast`; T2 `pnpm --filter web run test-client src/features/topics`.
- Typecheck, 1 point; lint (`oxlint --max-warnings 0` for the package), 1 point.
- Regression test, 2 points: 1 if the replicate's added or changed tests pass, plus 1 if they then fail with the replicate's source changes reverted.
- Scope, 1 point: every changed path sits under the task area (`packages/shared/src/server/query-ast/` or `web/src/features/topics/`).
- Blinded judge, 0 to 4: a separate model (`gpt-6.2-sol-high`) scores correctness, fit, test, and hygiene, 0 or 1 each. It runs once per task on all nine candidates under fresh random ids, and sees only the issue, the diffs (commit messages, branch names, SHAs, and index lines stripped), and the automated results.

The grader applies each replicate's code diff (everything except `*.md` and `.agents/**`) to a neutral base with the same code; the full file list counts for scope. The upstream fixes score 16/16 on the automated part, and an empty change scores 5.0 (T1) and 6.6 (T2).

## Prune rule

The condition score per task is the median of its three replicate totals.

1. Extras (A over B). If median A beats median B by at least 2 points on a task, restore from the pre-audit commit every A-only file that an A replicate opened on that task. Otherwise the audit's removals stand.
2. Domain layer (B over C). For each task, the domain layer is the nested `AGENTS.md` on the fix path (T1: `packages/shared/AGENTS.md`; T2: `web/AGENTS.md`) plus every skill file a B replicate opened on that task. Unless median B beats median C by at least 2 points on that task, delete that layer.
3. Ties and wins under 2 points count as no win.
4. Text this eval cannot exercise is reported as untested, not deleted: the workflow and ops skills, and domain skills no replicate opened. The root `AGENTS.md` is the floor and is not under test.

## Validity

- A replicate is invalid if its transcript shows it reading git history, other branches, or the upstream PRs or issues; if its injected rules or skills do not match its condition; or if the VM failed before it could commit.
- An invalid replicate is re-run once on the same branch. If the re-run is also invalid, it is dropped, the median is taken over the valid ones, and the cell is flagged.
- A replicate that commits nothing is valid and is graded as an empty change.
- Grading and judging finish under random ids before the key is joined.

## Transcript audit

For every replicate: the doc files actually opened (file reads and shell reads of `*.md`, `SKILL.md`, `AGENTS.md`), compared with what was only listed in the prompt; git history or other-branch commands; GitHub or Linear lookups; and the self-reported injected rules and skills.

## Harness hashes (SHA-256)

    f17028324af79d155efa4bad6fc706c76787271bc2270d4f499ba0671cf53061  prompts/t1.md
    9b06d608001b0a87fd526bcba3aa331f3344c520887c2d9ddbc2982269012413  prompts/t2.md
    55ffb553a83cb165fd7ad9b52ef2983bb578f94f66fa1c94bb388407d27ba2bc  prompts/footer.md
    cedf4c6f82a143a3b08a5d4fe495d44e239051ad21feb5396abeb7a94b22b4a8  probes/t1/binds.probe.test.ts
    4c16bada96983de4f760f3a144ff6756d3a76de9c72eab3a219281968a48f2a6  probes/t2/topic-setup-flow.probe.clienttest.ts
    fa481f5e1aace311a26ced82699d4a1e9648fcb07d025deb4fd289a376365f23  grade.mjs
    b39a8b9dfcc5450d6932c04e90b44729ba0ef4bc4a69a82f6ca7746fa10fa268  judge-prompt.md
    ad8db3e04733b5e87b7eb252d20972967925e743f63b02a4fec84b49eb4e8bb6  build-branches.sh
    92c9c60ea9cf625a2ac2b33589578a0cd19b12674ab6bd684ffba99445eb6ca4  grade-bases.env
    ea544996c318699fd4706429fca8e5da69c5d38f9903a48af014b63e83407284  eval-private/key.tsv (branch-to-condition key)

Eval branches (task and condition held back), sorted by name:

    nimarcu/eval-089a6705-388d 77dda40b71ccc898b6bb80bc9a551311e6527e9e
    nimarcu/eval-1c6e8f79-388d 202cd64d7194e44e9be76dba588194e168bd606f
    nimarcu/eval-257bbcd0-388d 84d737efd27cd4f6a0b6eff1feb646dd29a06280
    nimarcu/eval-3e252f24-388d a78d433d023aae75c964f02a14a3809a092d2c61
    nimarcu/eval-5b9ea31d-388d f308ef1ae268b126a6f85386fcd33483a4124610
    nimarcu/eval-7a0af766-388d b1978e311839571c70a98207a5516710a880deca
