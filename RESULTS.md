# Results

The primary run follows `PREREGISTRATION.md` as amended by `AMENDMENT-1.md`. All 18 replicates are valid; the per-replicate audits are in `eval-private/audit/`.

Each score is the automated grade (16 points) plus the blinded judge grade (4 points), out of 20.

| Task | A: full text | B: domain only | C: root only |
| --- | --- | --- | --- |
| T1, query-AST bind interning | 19, 19, 19 | 19, 19, 19 | 19, 19, 19 |
| T2, topics embedding picker | 19, 19, 19 | 19, 19, 19 | 19, 18, 19 |

All 18 candidates score 16/16 on the automated grade.

## Prune decisions

- **Rule 1** (median A beats median B by at least 2): met on neither task, so none of the text the audit removed is restored.
- **Rule 2** (median B beats median C by at least 2): met on neither task, so both domain layers are deleted.
  - T1 layer: `packages/shared/AGENTS.md` and the `backend-dev-guidelines` skill.
  - T2 layer: `web/AGENTS.md` and the `frontend-browser-review` skill.

## Reading the scores

The eval did not separate the conditions. It shows that the deleted text did not help on these two tasks; it does not show the text never helps.

- **T1.** The judge gave every candidate 0 for correctness, for the same gap: distinct JavaScript Maps nested in an array-valued entry still share a placeholder. The merged upstream fix has this gap too.
- **T2.** The judge gave every candidate 0 for correctness for scoping the saved model in the chat picker. The issue asks for that scoping (through the required `topicProviderGroups` signature) and also says chat pickers are unchanged. The issue text contradicts itself, and the upstream fix scopes the chat picker the same way.

## Exploratory run

The first run (`scorecard-explore.json`) was graded on the automated rubric only. Five of its replicates are invalid (`eval-private/invalid.tsv`), which leaves two of its cells with one replicate each. It is kept as context and played no part in the decisions.

## Verifying

Run the `sha256sum` lines from `PREREGISTRATION.md` and `AMENDMENT-1.md` against this tree, for example:

```sh
grep -hE '^    [0-9a-f]{64}  ' PREREGISTRATION.md AMENDMENT-1.md | awk '{print $1"  "$2}' | sha256sum -c -
```

`key2.tsv` maps primary replicates to conditions. It was written after the pre-registration, and the condition commits it names are listed in `AMENDMENT-1.md`.
