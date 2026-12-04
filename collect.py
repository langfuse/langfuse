#!/usr/bin/env python3
"""Fetch each finished replicate's own commit and write anonymized patches for grading.

Usage: collect.py
Reads /tmp/eval-private/heads.tsv (from heads.py). Writes
/tmp/eval/grading/<gid>.{patch,names,judge.diff} and appends to
/tmp/eval-private/gradeids.tsv (gid, rid, bcId, branch, task, head, dataset, commits).
"""
import os
import secrets
import subprocess

REPO = "/agent/repos/langfuse"
OUT = "/tmp/eval/grading"
PRIV = "/tmp/eval-private"
os.makedirs(OUT, exist_ok=True)

eval_branch_key = {}
for line in open(f"{PRIV}/key.tsv"):
    parts = line.split()
    if len(parts) >= 4 and parts[0].startswith("nimarcu/"):
        eval_branch_key[parts[0]] = {"task": parts[1], "commit": parts[3]}

base_for = {}
for line in open(f"{PRIV}/replicates.tsv"):
    parts = line.rstrip("\n").split("\t")
    if len(parts) == 3 and parts[0].startswith("R") and parts[2] in eval_branch_key:
        n = int(parts[0][1:])
        if 19 <= n <= 36:
            base_for[parts[0]] = {**eval_branch_key[parts[2]], "dataset": "explore"}
for line in open(f"{PRIV}/key2.tsv"):
    rid, _branch, task, _cond, commit = line.rstrip("\n").split("\t")
    base_for[rid] = {"task": task, "commit": commit, "dataset": "primary"}

done = set()
ids_path = f"{PRIV}/gradeids.tsv"
if os.path.exists(ids_path):
    done = {line.split("\t")[1] for line in open(ids_path)}
if os.path.exists(f"{PRIV}/invalid.tsv"):
    done |= {line.split("\t")[0] for line in open(f"{PRIV}/invalid.tsv")}


def git(*args, check=True):
    return subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True, check=check)


TEXT_EXCLUDES = [":(exclude,glob)**/*.md", ":(exclude,glob).agents/**", ":(exclude,glob)**/.agents/**"]

for line in open(f"{PRIV}/heads.tsv"):
    rid, bc, branch, sha = line.rstrip("\n").split("\t")
    if rid in done or rid not in base_for:
        continue
    if branch == "-":
        print(f"{rid}: no resolved push; skipped")
        continue
    info = base_for[rid]
    base = info["commit"]
    head = base
    if branch != "-":
        fetched = git("fetch", "-q", "origin", branch, check=False)
        if fetched.returncode != 0:
            print(f"{rid}: fetch failed: {fetched.stderr.strip()[:200]}")
            continue
        head = git("rev-parse", f"{sha}^{{commit}}" if sha else "FETCH_HEAD").stdout.strip()
    if git("merge-base", "--is-ancestor", base, head, check=False).returncode != 0:
        print(f"{rid}: {head[:10]} does not descend from its base {base[:10]}; skipped")
        continue
    commits = int(git("rev-list", "--count", f"{base}..{head}").stdout.strip())
    gid = "g" + secrets.token_hex(3)
    code_patch = git("diff", "--binary", base, head, "--", ".", *TEXT_EXCLUDES).stdout
    names = git("diff", "--name-only", base, head).stdout
    judge = git("diff", "--no-color", base, head).stdout
    judge = "\n".join(l for l in judge.split("\n") if not l.startswith("index "))
    open(f"{OUT}/{gid}.patch", "w").write(code_patch)
    open(f"{OUT}/{gid}.names", "w").write(names)
    open(f"{OUT}/{gid}.judge.diff", "w").write(judge)
    with open(ids_path, "a") as fh:
        fh.write(f"{gid}\t{rid}\t{bc}\t{branch}\t{info['task']}\t{head}\t{info['dataset']}\t{commits}\n")
    print(f"{rid} -> {gid} ({info['task']}, {info['dataset']}) commits={commits} files={len(names.split())}")
