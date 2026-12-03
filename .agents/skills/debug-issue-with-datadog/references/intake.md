# Intake

Extract every signal before touching Datadog: the wrong window or service tag can hide the real cause.

## Sources

- **Linear issue:** fetch the issue (with relations) and its comments separately via the Linear MCP (`get_issue`, `list_comments`). Langfuse triages inside the issue description, which grows reaction blocks (`projectId: <one-line note>`) as on-call investigates; treat description and comments as authoritative. Read linked PRs and commits (what was tried; a half-merged fix often reveals the original theory) and labels (`integration-posthog`, `feat-exports`), which map to subsystems in `repo-debug-map.md`.
- **GitHub issue:** `gh issue view <url-or-number> --json title,body,labels,comments,assignees`; copy the top stack frames, which usually map to a handler file.
- **Pasted error or incident:** treat it as the description. Note the throwing module (handler, SDK, infra), whether it is a user-input failure (4xx, validation, auth) or infra failure (5xx, timeout, OOM, DNS, pool exhaustion), and the error class. A `projectId` anchors every query; a Datadog `traceId` goes straight to `get_datadog_trace`.

## Notes block (mark unknowns `?`, never guess)

- **Subsystem**, mapped via `repo-debug-map.md`.
- **Region(s):** `prod-eu`, `prod-us`, `prod-hipaa`, `prod-jp`; if unknown, query both sites.
- **Service:** usually `service:worker`; UI or API timeouts are `service:web`. Check both when unsure.
- **Window:** 7 days back from the issue's `createdAt`, or the referenced incident or alert window ±1 day.
- **`projectId`(s):** cuid-shaped (`cl…` / `cm…`, 25 chars); Linear reaction blocks are often lists of them.
- **Error substrings** to search logs for (`Header overflow`, `Timeout error.`, `HTTP 403`, `DNS lookup failed`, `Cannot write to canceled buffer`, `connection pool`).
- **Already-attempted fixes:** read their diffs; the analysis must not re-recommend something shipped.

The playbook needs subsystem, region, and window; the repo map needs the subsystem; the output template needs the affected projects.
