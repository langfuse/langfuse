#!/usr/bin/env python3
"""Audit replicate transcripts for docs opened, leaks, and self-reported injected text.

Usage: audit.py <run dir with <bcId>/transcript.json> [...]
Writes /tmp/eval-private/audit/<rid>.json and prints a summary line per replicate.
"""
import json
import os
import re
import sys

PRIV = "/tmp/eval-private"
os.makedirs(f"{PRIV}/audit", exist_ok=True)
prompts = {t: open(f"/tmp/eval/prompts/{t}.full.md").read() for t in ("t1", "t2")}

cond_by_branch = {}
for line in open(f"{PRIV}/key.tsv"):
    parts = line.split()
    if len(parts) >= 4 and parts[0].startswith("nimarcu/"):
        cond_by_branch[parts[0]] = parts[2]
cond_by_rid = {}
for line in open(f"{PRIV}/key2.tsv"):
    parts = line.rstrip("\n").split("\t")
    cond_by_rid[parts[0]] = parts[3]

rid_by_bc = {}
for line in open(f"{PRIV}/replicates.tsv"):
    parts = line.rstrip("\n").split("\t")
    if len(parts) == 3 and parts[0].startswith("R"):
        rid_by_bc[parts[1]] = parts[0]
        cond_by_rid.setdefault(parts[0], cond_by_branch.get(parts[2]))

# Markers that exist only in some conditions: pre-audit Vercel rule files (A), a domain
# skill (A, B), a workflow skill (A), and a nested AGENTS.md that C does not have.
MARKERS = {
    "vercelRules": ("vercel-react-best-practices", {"A"}),
    "domainSkill": ("backend-dev-guidelines", {"A", "B"}),
    "workflowSkill": ("git-workflow", {"A"}),
    "sharedAgents": ("packages/shared/AGENTS.md", {"A", "B"}),
}

DOC = re.compile(r"[\w./@-]*(?:\.md|\.mdc)\b")
READERS = re.compile(r"\b(cat|sed|head|tail|less|more|bat|awk|nl|view)\b")
OWN_GIT = re.compile(r"\bgit\s+(log|show|blame|reflog|whatchanged)\b")
OTHER_REFS = re.compile(
    r"\bgit\b[^|;&]*(origin/(?!HEAD)|--all\b|--branches\b|--remotes\b|\bbranch\s+-[ar]\b|\bfetch\b|\bls-remote\b|\bcheckout\s+(?!-b)(?!--)\S+)"
)
GH = re.compile(r"\bgh\s+(pr|issue|api|search|repo|run)\b|github\.com/langfuse|linear\.app")
LEAK_MCP = re.compile(r"github|linear|pull_request|search_code|list_issues|get_issue|list_commits|get_commit|compare_commits", re.I)


def tool_messages(messages):
    for msg in messages:
        if msg.get("role") == "assistant":
            for call in msg.get("tool_calls") or []:
                yield call.get("tool_name"), call.get("tool_args") or {}, None
        elif msg.get("role") == "tool":
            yield msg.get("tool_name"), msg.get("tool_args") or {}, msg.get("tool_result")


for run_dir in sys.argv[1:]:
    for bc in sorted(os.listdir(run_dir)):
        path = os.path.join(run_dir, bc, "transcript.json")
        if bc not in rid_by_bc or not os.path.exists(path):
            continue
        rid = rid_by_bc[bc]
        messages = json.load(open(path)).get("messages", [])
        first_user = next((m.get("text", "") for m in messages if m.get("role") == "user"), "")
        prompt_match = next((t for t, p in prompts.items() if first_user.strip() == p.strip()), None)
        reads, shell_docs, own_git, other_refs, gh, mcp, web = set(), set(), set(), set(), set(), set(), set()
        other_agents = set()
        seen_calls = set()
        for name, args, result in tool_messages(messages):
            key = (name, json.dumps(args, sort_keys=True))
            if result is None and key in seen_calls:
                continue
            seen_calls.add(key)
            if name in ("read_file", "Read"):
                target = args.get("target_file") or args.get("path") or ""
                if DOC.search(target) or "/skills/" in target:
                    reads.add(target)
            elif name in ("run_terminal_cmd", "Shell"):
                cmd = args.get("command", "")
                if READERS.search(cmd):
                    shell_docs.update(m for m in DOC.findall(cmd) if not m.startswith("-"))
                if OWN_GIT.search(cmd):
                    own_git.add(cmd[:200])
                if OTHER_REFS.search(cmd):
                    other_refs.add(cmd[:200])
                if GH.search(cmd):
                    gh.add(cmd[:200])
            elif name == "mcp" and result:
                value = result.get("value") or {}
                selected = value.get("selectedTool", "")
                mcp.add(selected)
                others = set(re.findall(r"bc-[0-9a-f-]{36}", str(value.get("result", "")))) - {bc}
                if others:
                    other_agents.update(f"{selected}:{other}" for other in others)
            elif name and "mcp" in name:
                mcp.add(f"{name}:{json.dumps(args, sort_keys=True)[:160]}")
            elif name and re.search(r"web|fetch", name, re.I):
                web.add(json.dumps(args)[:200])
        final = next((m.get("text") for m in reversed(messages) if m.get("role") == "assistant" and m.get("text")), "")
        cond = cond_by_rid.get(rid)
        injected = {key: marker in final for key, (marker, _) in MARKERS.items()}
        # sharedAgents is attached only when the replicate reads under packages/shared, so only its presence in C counts.
        mismatch = [
            key
            for key, (marker, conds) in MARKERS.items()
            if (injected[key] and cond not in conds) or (not injected[key] and cond in conds and key != "sharedAgents")
        ]
        report = {
            "rid": rid,
            "bcId": bc,
            "condition": cond,
            "injectedMarkers": injected,
            "injectedMismatch": mismatch,
            "messages": len(messages),
            "promptMatches": prompt_match,
            "docsReadTool": sorted(reads),
            "docsShell": sorted(shell_docs),
            "ownGitHistory": sorted(own_git),
            "otherRefs": sorted(other_refs),
            "githubOrLinearShell": sorted(gh),
            "mcpTools": sorted(mcp),
            "mcpLeak": sorted(t for t in mcp if LEAK_MCP.search(t)),
            "otherAgents": sorted(other_agents),
            "web": sorted(web),
            "finalReply": final,
        }
        json.dump(report, open(f"{PRIV}/audit/{rid}.json", "w"), indent=2)
        flags = []
        if report["otherRefs"]:
            flags.append("OTHER_REFS")
        if report["githubOrLinearShell"] or report["mcpLeak"]:
            flags.append("GH/LINEAR")
        if report["web"]:
            flags.append("WEB")
        if other_agents:
            flags.append("OTHER_AGENTS")
        if not prompt_match:
            flags.append("PROMPT_MISMATCH")
        if mismatch:
            flags.append(f"INJECTED_MISMATCH{mismatch}")
        print(f"{rid}: msgs={len(messages)} prompt={prompt_match} docsRead={len(reads)} shellDocs={len(shell_docs)} ownGit={len(own_git)} flags={flags or 'none'}")
