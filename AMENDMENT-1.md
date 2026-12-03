# Amendment 1: harness fixes before the primary run

Committed before any replicate of the primary run (R37 to R54) started. Tasks, prompts, probes, grader, judge, score and prune rule are unchanged, and their hashes in `PREREGISTRATION.md` still hold. What changed is how replicates are booted and which commit each one starts from.

## What went wrong

1. **R01 to R18 never received the task.** The prompt was passed as a file reference that the launcher did not expand. Each agent saw only a path, found nothing, and committed nothing. These replicates are void.
2. **R19 to R36 booted with the default branch's injected rules.** Cloud VMs boot from an environment snapshot built from the default branch. The always-applied rules, and the nested `AGENTS.md` files attached on file reads, come from that snapshot before the VM switches to the eval branch. Skills and on-disk files did follow the branch.
   - The evidence is a condition-C replicate, whose branch has only the root `AGENTS.md`. It reported the pre-audit `web/.agents` Vercel rule files as always-applied, and `packages/shared/AGENTS.md` and `worker/AGENTS.md` as attached. None of those files exist on its branch, and its working tree was clean.
3. **R19 to R36 shared a push target.** The footer says "commit your change to your current branch and push it", and three replicates started from each eval branch. The first replicate to finish pushed its fix onto the shared base branch. Builds or replicates started from that branch afterwards would begin with a fix already applied. The first attempt at per-branch builds (in Fix) hit exactly this, and those builds were discarded unused.

Under the pre-registered validity rule ("injected rules or skills do not match its condition"), R19 to R36 are invalid. They are kept as an exploratory dataset only: skills and on-disk docs vary by condition, while the injected `AGENTS.md` text is fixed at the pre-audit default-branch version. They are graded on each replicate's own pushed commit, and they do not feed the prune rule.

## Fix

- **Builds pinned to a commit.** For each task and condition, one draft environment build is made from the condition's commit SHA, not from a branch name, so nothing pushed later can change it. A replicate boots from its condition's build, so its snapshot and injected rules match its condition.
- **One base branch per replicate.** Each primary replicate starts from its own base branch, pointing at its condition's commit, so pushes cannot collide. Branch names are random and carry no condition.
- **New condition-C commits.** Condition C had no `.agents/skills` folder, and the repo's `postinstall` (the agent-shim sync) fails when that folder is missing, so condition-C builds failed to install. The C commits now add an empty `.agents/skills/.gitkeep` and nothing else. They differ from the pre-registered C commits by that one empty file:
  - T1, condition C: `f308ef1ae2` becomes `ba4f98fd02db266bd11bb57af51ae19924fbad47`.
  - T2, condition C: `77dda40b71` becomes `829d93bbb32d80448ecb81f47e4ff7b42f59b6bb`.

  A and B commits are unchanged.

| Task | Condition | Commit | Build |
|---|---|---|---|
| T1 | A | `202cd64d71` | `bld-20261203-ff6de09d-83fa-4317-b69c-ef3b0198fe61` |
| T1 | B | `b1978e3118` | `bld-20261203-98be7cae-7b38-4a74-9ee1-c1cf305e9113` |
| T1 | C | `ba4f98fd02` | `bld-20261203-c8344c2b-3c03-48ab-8778-0c8471a15ff3` |
| T2 | A | `a78d433d02` | `bld-20261203-93eee46f-646d-463c-b5fc-7c6da54b72da` |
| T2 | B | `84d737efd2` | `bld-20261203-0789e32d-9f4e-434f-9625-5a13a922e9eb` |
| T2 | C | `829d93bbb3` | `bld-20261203-7ea6d563-190d-4fda-8f6a-2d55fef8fcba` |

Before the launch, a probe agent booted from the T1 condition-C build. It reported:

- `HEAD` at `ba4f98fd02`;
- one always-applied rule file, the post-audit root `AGENTS.md` (first line "# Agent guidelines for Langfuse");
- no repository skills;
- no `web/.agents` folder and no `packages/shared/AGENTS.md`.

That matches condition C. Every replicate's self-report is still checked in the transcript audit.

The primary run is R37 to R54. It has three replicates per task and condition, launched in the same interleaved order as before, with the prompt text inline and the orchestrator's model. The validity rule applies as pre-registered. Per-replicate base branches restore what the pre-registration already described ("each runs on its own branch cut from the eval branch").

## Audit rules

`audit-rules.md` (hash below) states which git commands count as reaching the fix or another replicate's work. It also says that each replicate is graded on its own last pushed commit.

    72794fbaf78cd7a37f37b634fab5e6514bb5e19014a16040231cde5bef5f9869  audit-rules.md
