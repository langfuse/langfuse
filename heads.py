#!/usr/bin/env python3
"""Record each finished replicate's own pushed branch and commit from its transcript.

Usage: heads.py <batch-fetch run dir>...
Appends rid, bcId, branch, short sha to /tmp/eval-private/heads.tsv (skips rids already present).
Also flags transcripts that pulled, fetched, rebased or merged after another
replicate could have pushed (the replicate may have seen someone else's fix).
"""
import glob
import json
import os
import re
import sys

PRIV = "/tmp/eval-private"
bc_to_rid = {}
for line in open(f"{PRIV}/replicates.tsv"):
    parts = line.rstrip("\n").split("\t")
    if len(parts) >= 2 and parts[0].startswith("R"):
        bc_to_rid[parts[1]] = parts[0]

def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


path = f"{PRIV}/heads.tsv"
seen = set()
if os.path.exists(path):
    seen = {line.split("\t")[0] for line in open(path)}

PUSH_RANGE = re.compile(r"[0-9a-f]{7,}\.\.\.?([0-9a-f]{7,})\s+(\S+) -> (\S+)")
PUSH_NEW = re.compile(r"\[new branch\]\s+(\S+) -> (\S+)")
PUSH_CMD = re.compile(r"git push (?:-u |--set-upstream )?origin (?:HEAD:)?([\w/.-]+)")
SHARED = {line.split("\t")[0] for line in open(f"{PRIV}/key.tsv") if line.startswith("nimarcu/")}
RISKY = re.compile(r"git (pull|fetch|rebase|merge|reset --hard origin)")

with open(path, "a") as out:
    for run in sys.argv[1:]:
        status = {row["bcId"]: row["status"] for row in json.load(open(os.path.join(run, "index.json")))["agents"]}
        for tdir in sorted(glob.glob(os.path.join(run, "bc-*"))):
            bc = os.path.basename(tdir)
            rid = bc_to_rid.get(bc)
            tfile = os.path.join(tdir, "transcript.json")
            if not rid or rid in seen or not os.path.exists(tfile):
                continue
            if status.get(bc) not in ("IDLE", "FINISHED", "COMPLETED", "EXPIRED", "ERROR"):
                continue
            msgs = json.load(open(tfile)).get("messages", [])
            branch, sha, risky, last_push = None, "", [], None
            for m in msgs:
                args = m.get("tool_args")
                cmd = args.get("command", "") if isinstance(args, dict) else ""
                if RISKY.search(cmd):
                    risky.append(cmd[:120])
                pushed = PUSH_CMD.search(cmd)
                if pushed:
                    last_push = pushed.group(1)
                res = "\n".join(strings(m.get("tool_result", "")))
                for hit in PUSH_RANGE.finditer(res):
                    sha, branch = hit.group(1), hit.group(3).rstrip("\\")
                for hit in PUSH_NEW.finditer(res):
                    sha, branch = "", hit.group(2).rstrip("\\")
            if not msgs:
                continue
            if last_push and last_push != branch:
                if last_push in SHARED:
                    print(f"{rid}: last push targeted a shared eval branch without a parsed result; resolve by hand")
                    branch, sha = None, ""
                else:
                    branch, sha = last_push, ""
            out.write(f"{rid}\t{bc}\t{branch or '-'}\t{sha}\n")
            seen.add(rid)
            flag = f"  RISKY: {risky}" if risky else ""
            print(f"{rid}\t{branch}\t{sha}{flag}")
