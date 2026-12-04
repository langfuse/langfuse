#!/usr/bin/env python3
"""Build one blinded judge packet per task for a dataset and commit each as an orphan branch.

Usage: judge-packets.py <primary|explore> [task ...]
For each task: /tmp/eval/judge/<dataset>-<task>/ with the issue, the judge instructions,
candidates/<jid>.diff and automated/<jid>.json. Candidate ids are fresh and random;
the jid -> gid map goes to /tmp/eval-private/judgeids.tsv. Prints each packet's orphan commit.
"""
import json
import os
import secrets
import shutil
import subprocess
import sys

dataset = sys.argv[1]
only_tasks = set(sys.argv[2:])
PRIV = "/tmp/eval-private"
REPO = "/agent/repos/langfuse"

rows = [line.rstrip("\n").split("\t") for line in open(f"{PRIV}/gradeids.tsv")]
by_task = {}
for gid, rid, _bc, _branch, task, _head, ds, _commits in rows:
    if ds == dataset and (not only_tasks or task in only_tasks):
        by_task.setdefault(task, []).append(gid)

AUTOMATED_KEYS = ["changedFiles", "applied", "probe", "probePoints", "suitePoints", "typecheckPoints",
                  "lintPoints", "regression", "regressionPoints", "scopePoints", "automatedPoints"]

for task, gids in sorted(by_task.items()):
    out = f"/tmp/eval/judge/{dataset}-{task}"
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(f"{out}/candidates")
    os.makedirs(f"{out}/automated")
    shutil.copy(f"/tmp/eval/prompts/{task}.md", f"{out}/ISSUE.md")
    shutil.copy("/tmp/eval/judge-prompt.md", f"{out}/INSTRUCTIONS.md")
    secrets.SystemRandom().shuffle(gids)
    with open(f"{PRIV}/judgeids.tsv", "a") as fh:
        for gid in gids:
            jid = "c" + secrets.token_hex(3)
            fh.write(f"{jid}\t{gid}\t{dataset}\t{task}\n")
            shutil.copy(f"/tmp/eval/grading/{gid}.judge.diff", f"{out}/candidates/{jid}.diff")
            result = json.load(open(f"/tmp/eval/results/{gid}.json"))
            json.dump({k: result[k] for k in AUTOMATED_KEYS if k in result}, open(f"{out}/automated/{jid}.json", "w"), indent=2)
    env = {**os.environ, "GIT_INDEX_FILE": f"/tmp/judge-index-{dataset}-{task}", "GIT_WORK_TREE": out,
           "GIT_AUTHOR_NAME": "workspace", "GIT_AUTHOR_EMAIL": "workspace@example.invalid",
           "GIT_COMMITTER_NAME": "workspace", "GIT_COMMITTER_EMAIL": "workspace@example.invalid",
           "GIT_AUTHOR_DATE": "2026-12-01T00:00:00Z", "GIT_COMMITTER_DATE": "2026-12-01T00:00:00Z"}
    if os.path.exists(env["GIT_INDEX_FILE"]):
        os.remove(env["GIT_INDEX_FILE"])
    subprocess.run(["git", "add", "-A", "."], cwd=out, env={**env, "GIT_DIR": f"{REPO}/.git"}, check=True)
    tree = subprocess.run(["git", "write-tree"], cwd=out, env={**env, "GIT_DIR": f"{REPO}/.git"},
                          capture_output=True, text=True, check=True).stdout.strip()
    commit = subprocess.run(["git", "commit-tree", tree, "-m", "Review packet"], cwd=out,
                            env={**env, "GIT_DIR": f"{REPO}/.git"}, capture_output=True, text=True, check=True).stdout.strip()
    print(f"{dataset}-{task}\t{len(gids)} candidates\t{commit}")
