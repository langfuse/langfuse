#!/usr/bin/env python3
"""Join grades, judge scores, condition key and transcript audit; apply the pre-registered prune rule.

Usage: score.py <primary|explore> [judge-json ...]
Each judge JSON maps candidate id -> {correctness, fit, test, hygiene, total, reason}.
Writes /tmp/eval-private/scorecard-<dataset>.json and prints the scorecard.
"""
import json
import statistics
import sys

PRIV = "/tmp/eval-private"
dataset = sys.argv[1]

judge = {}
for path in sys.argv[2:]:
    judge.update(json.load(open(path)))
gid_by_jid = {}
for line in open(f"{PRIV}/judgeids.tsv"):
    jid, gid, ds, _task = line.rstrip("\n").split("\t")
    if ds == dataset:
        gid_by_jid[jid] = gid
judge_by_gid = {gid_by_jid[jid]: score for jid, score in judge.items() if jid in gid_by_jid}

cond_by_rid = {}
for line in open(f"{PRIV}/key2.tsv"):
    rid, _branch, task, cond, _commit = line.rstrip("\n").split("\t")
    cond_by_rid[rid] = cond
eval_cond = {line.split()[0]: line.split()[2] for line in open(f"{PRIV}/key.tsv") if line.startswith("nimarcu/")}
for line in open(f"{PRIV}/replicates.tsv"):
    parts = line.rstrip("\n").split("\t")
    if len(parts) == 3 and parts[2] in eval_cond:
        cond_by_rid.setdefault(parts[0], eval_cond[parts[2]])

invalid = {}
try:
    for line in open(f"{PRIV}/invalid.tsv"):
        parts = line.rstrip("\n").split("\t")
        invalid[parts[0]] = parts[-1]
except FileNotFoundError:
    pass

REPO_PREFIX = "/agent/repos/langfuse/"


def docs_opened(rid):
    try:
        audit = json.load(open(f"{PRIV}/audit/{rid}.json"))
    except FileNotFoundError:
        return []
    docs = set()
    for path in audit["docsReadTool"] + audit["docsShell"]:
        path = path[len(REPO_PREFIX):] if path.startswith(REPO_PREFIX) else path
        for shim in (".claude/skills/", ".cursor/skills/", ".codex/skills/"):
            if path.startswith(shim):
                path = ".agents/skills/" + path[len(shim):]
        docs.add(path)
    return sorted(docs)


rows = []
for line in open(f"{PRIV}/gradeids.tsv"):
    gid, rid, _bc, _branch, task, _head, ds, _commits = line.rstrip("\n").split("\t")
    if ds != dataset:
        continue
    result = json.load(open(f"/tmp/eval/results/{gid}.json"))
    j = judge_by_gid.get(gid)
    rows.append({
        "rid": rid, "gid": gid, "task": task, "cond": cond_by_rid[rid],
        "automated": result["automatedPoints"],
        "judge": j["total"] if j else None,
        "judgeDetail": j,
        "total": result["automatedPoints"] + (j["total"] if j else 0),
        "docs": docs_opened(rid),
    })

cells = {}
for row in rows:
    cells.setdefault((row["task"], row["cond"]), []).append(row)

summary = {"dataset": dataset, "rows": sorted(rows, key=lambda r: (r["task"], r["cond"], r["rid"])), "cells": {}, "decisions": {}}
for (task, cond), cell in sorted(cells.items()):
    totals = [r["total"] for r in cell]
    summary["cells"][f"{task}-{cond}"] = {"n": len(cell), "totals": totals, "median": statistics.median(totals)}

DOMAIN_AGENTS = {"t1": "packages/shared/AGENTS.md", "t2": "web/AGENTS.md"}
for task in sorted({r["task"] for r in rows}):
    med = {c: summary["cells"].get(f"{task}-{c}", {}).get("median") for c in "ABC"}
    if None in med.values():
        summary["decisions"][task] = {"medians": med, "note": "incomplete"}
        continue
    a_docs = sorted({d for r in cells[(task, "A")] for d in r["docs"]})
    b_skills = sorted({d for r in cells[(task, "B")] for d in r["docs"] if d.startswith(".agents/skills/")})
    summary["decisions"][task] = {
        "medians": med,
        "rule1_A_beats_B_by_2": med["A"] - med["B"] >= 2,
        "rule1_restore_candidates_opened_by_A": a_docs,
        "rule2_B_beats_C_by_2": med["B"] - med["C"] >= 2,
        "rule2_domain_layer": [DOMAIN_AGENTS[task], *b_skills],
    }

json.dump(summary, open(f"{PRIV}/scorecard-{dataset}.json", "w"), indent=2)
for key, cell in summary["cells"].items():
    print(f"{key}: n={cell['n']} totals={cell['totals']} median={cell['median']}")
for task, decision in summary["decisions"].items():
    print(task, json.dumps(decision))
if invalid:
    print("invalid:", invalid)
