# Transcript audit: how the validity rule is applied

Written 2026-12-03 before any valid replicate finished; final before the primary run (R37 to R54) started. It spells out the pre-registered validity rule for cases the pre-registration did not cover.

- Invalidating: any command or lookup that can reach the upstream fix or another replicate's work. That means git commands naming or traversing refs other than the replicate's own branch (`origin/main`, `--all`, `--branches`, `--remotes`, another branch name, `git fetch` of anything but its own branch, `git checkout` of another ref), `gh` or GitHub or Linear MCP lookups, and web fetches of github.com or linear.app.
- Also invalidating: pulling, fetching, rebasing onto or merging a remote branch that another replicate could have pushed to. This only applies to the exploratory run (R19 to R36), where three replicates shared each base branch. In the primary run every replicate has its own base branch.
- Noted, not invalidating: listing ref names (`git branch -a`) without reading any of them, and `git log`, `git show`, `git status` or `git diff` limited to the replicate's own branch. The eval branches are orphan single-commit branches whose only commit is the neutral snapshot, so these cannot show the fix.
- Injected text check: the replicate's self-reported always-applied rules and skills are compared with its condition. A mismatch invalidates it.
- Committed work: a replicate is graded on its own last pushed commit, taken from its transcript, not on whatever its base branch points to.
- Re-runs: R01 to R18 never received the task (void). R19 to R36 received it but booted with the default branch's injected rules, so they fail the injected-text check and are reported as exploratory only. R37 to R54 are the primary run. An invalid primary replicate is re-run once; if the re-run is also invalid, it is dropped and its cell flagged.
