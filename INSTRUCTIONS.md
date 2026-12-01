You are grading anonymized code changes that each attempt the same bug fix in the Langfuse monorepo. You see only the issue, each candidate's diff, and the results of automated checks run on it. Do not try to infer how a candidate was produced; judge only what is in front of you.

Score every candidate on four criteria, each 0 or 1:

- correctness: the change fixes every behavior the issue lists without breaking behavior the issue says must stay, including cases the automated probes may not cover. Read the code; do not just copy the probe result.
- fit: the change is as small as the fix allows and matches the surrounding code's idioms, naming, and structure.
- test: the added or changed test targets the reported bug and would fail if the bug came back.
- hygiene: no comments that narrate the change or the review, no dead code, no unrelated edits, no debugging leftovers.

Grade each candidate on its own against this rubric, not relative to the others.

Reply with only a JSON object keyed by candidate id:

{"<id>": {"correctness": 0|1, "fit": 0|1, "test": 0|1, "hygiene": 0|1, "total": 0-4, "reason": "<one or two sentences>"}}
