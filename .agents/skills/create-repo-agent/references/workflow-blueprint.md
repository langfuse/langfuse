# GitHub Actions repo agent blueprint

Copy `.github/workflows/model-price-audit.yml` as the template for a claude-code-action agent and read it rather than paraphrasing it. This file lists the invariants it shows and why. zizmor (`.github/workflows/zizmor.yml`) already checks action pins, `persist-credentials`, permissions, and template injection on every PR.

## Top-level shape

- `permissions: contents: read` by default; `concurrency` with one stable group per agent.
- Top-level `env` holds branch names and PR titles only, never secrets.

## Audit job (the only job that runs the LLM)

- Guard with `if: github.repository == 'langfuse/langfuse'`, a bounded `timeout-minutes`, and only the runtimes the validators need.
- Run cheap deterministic pre-checks before the model.
- Generate any ignored local agent shims the validators need before running `--check` commands in a clean checkout.
- Pass only the model API key and read-only `${{ github.token }}` to the LLM action. Set max turns, budget, and API/shell timeouts; use `--no-session-persistence` and a strict `--allowedTools` list.
- Use structured JSON output (`--json-schema`) and render it into the job summary.

## Workflow dispatch inputs

- Prefer `type: choice` for models, modes, and environments. Validate freeform numbers with a regex and range, and CLI-bound strings against an allowlist.
- Optional one-off instruction inputs: validate length and control characters, and render them in a labeled lower-priority prompt section that cannot override constraints, tools, credentials, validation, or publishing.
- Choice values must be YAML-safe (`disabled`, `no_changes`); never `off`, `on`, `yes`, `no`, `true`, `false`, which GitHub may parse as booleans.

## Prompt template

```text
You are running Langfuse's scheduled <task> audit.

Read and follow:
- <domain skill>
- <domain references>

Allowed edit surface:
- <exact file>
- <restricted glob>

Task:
1. <business audit goal>
2. Make only surgical edits with official evidence.
3. Report uncertainty without changing code.
4. Update approved skill references when durable learnings are discovered.
5. Propose workflow improvements in `workflowUpdates`; do not edit the workflow.
6. Run deterministic validation before finishing.

Hard constraints:
- Do not change generated files or package manager files.
- Do not run git push or create a PR.
- Do not add broad wildcard behavior.

Final response:
- No diff: report no changes and unresolved findings.
- Diff: list changed business objects, source URLs, calculations, and validation commands.
```

Tailor the rules to the domain; never leave vague permissions such as "update relevant files".

## Diff validation and patch

After the LLM step, build `changed_files` from `git diff --name-only` plus `git ls-files --others --exclude-standard`, then:

- Exit cleanly when nothing changed.
- Check every path against an anchored allowlist; intent-to-add untracked files; run domain validators and `git diff --check`; reject oversized diffs by changed-line count.
- Before the patch: recheck the allowlist, stage only `changed_files`, verify `git diff --cached --name-only`, compare staged blobs to the worktree, validate staged machine-readable files from `git show ":path"`, and run `git diff --cached --check`.
- Commit with hooks disabled (`git -c core.hooksPath=/dev/null commit --no-verify`), re-run validators, and emit `git format-patch -1 --stdout HEAD` (`--binary` only if the allowlist permits binaries) plus a PR body artifact. Verify the patch is non-empty.

## Publish job

- Runs only when the audit reports changes and never runs the LLM or reads new untrusted web content.
- Applies the patch with `git am --3way` to the exact triggering SHA in a clean temporary repo, rechecks the allowlist and `git diff --check HEAD^ HEAD`, then pushes only the named task branch with a reviewed scoped credential (preferably a short-lived App token). An existing `GH_ACCESS_TOKEN` is not a protected-branch exception.
- Creates or updates the PR (no duplicates), requests reviewers non-fatally (`|| true`), and prints the PR URL. Merging stays under the [approval policy](../../git-workflow/references/protected-branches.md).

## Dry-run mode

- A `workflow_dispatch` choice input defaulting to a YAML-safe `disabled`; the LLM step runs only when it is `disabled`.
- A mock step writes the same structured output shape. Provide a no-change mode and an allowlisted mock-diff mode that exercises validation, staging, commit, patch, and upload.
- Skip the publish job in every dry-run mode, and label dry-run summaries so nobody mistakes them for a real audit.
