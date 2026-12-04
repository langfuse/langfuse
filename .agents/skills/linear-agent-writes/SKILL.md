---
name: linear-agent-writes
description: Use when the user explicitly asks to create, edit, or comment on a Linear issue; act within scope, without routine handover prompts or repeated approval.
---

# Requested Linear work

- An explicit request to create, edit, or comment on an issue authorizes that action. Perform it without another proposal or confirmation; ask only for missing details or consequential ambiguity.
- Keep writes brief, mark agent-written content when acting through a human account, and preserve unrelated human prose and private data.
- Stay within the request: no unsolicited tickets, comments, handovers, labels, assignments, status changes, or reprioritization.
- In Cursor Cloud, use the configured `LINEAR_API_KEY` (`LINEAR_TOKEN` or `LINEAR_API_TOKEN` aliases) when MCP OAuth is unavailable; interactive MCP authorization cannot complete in a headless run. Never print or log the token; report only whether access worked.
- If tracker access is unavailable, say so once, only when it blocks a requested action, then continue independent work. Do not interrupt unrelated work with tracker setup requests or paste-ready handover blocks.
