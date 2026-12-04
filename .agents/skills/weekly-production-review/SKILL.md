---
name: weekly-production-review
description: |
  Use when preparing a Langfuse weekly production review: what broke last week,
  production bugs, Datadog alerts or error patterns, incident.io activity, or
  pager load.
---

# Weekly production review

A source-grounded review across Datadog, incident.io, and Linear: factual, table-first, and auditable from the linked rows.

## Scope

- "Last week" is the previous Monday through Sunday in the user's timezone, not a rolling seven days. State the local and UTC windows in one scope line.
- Cover `prod-us`, `prod-eu`, `prod-hipaa`, and `prod-jp` unless narrowed. Datadog query shapes and site routing: `datadog-query-recipes`.
- Read-only, returned in chat. Do not touch incident.io records, follow-ups, alerts, monitors, Slack, files, or production systems unless asked after the review; use `linear-agent-writes` only for a requested tracker action. Create no report files or local workspaces unless a required tool workflow does so or the user asks.
- Write `No measurements found` when a signal cannot be queried or measured.

## Workflow

1. Confirm the window and timezone.
2. **incident.io incidents:** public or customer-facing incidents in the window (accepted incidents, visibility, follow-ups, status).
3. **incident.io alert load:** alert or escalation stats for the primary Langfuse escalation path or team. A pager-load dashboard URL's `escalation_path` parameter is a scope hint; use its date range only if the user scopes the review to it. Group by paged engineer and time-of-day bucket.
4. **Linear bugs:** every `bug`-labeled ticket created, updated, completed, or still open with production evidence in the window. Text searches (`prod`, `incident`, `Datadog`) enrich but are not the universe. Read details and comments when status, owner, or evidence is unclear.
5. **Datadog alerts and pages:** use incident.io alerts or escalations when they are the pages, plus Datadog monitor and event data. Paginate until the window is exhausted, across every production environment, and group repeated firings by monitor title or ID, environment, service or team, and trigger reason.
6. **Deep dive every alert cluster** before writing its row; never stop at the monitor title or count. Read the monitor's runbook in the infrastructure repo (`runbooks/<slug>.md`) first. Then inspect matching APM spans, representative traces, related logs and errors, failed job logs, dependency spans, queue backlog or delay, and the monitor window. Evidence goes in the alerts table, not a separate deep-dive table.
7. **Datadog error log patterns:** see the logs table.
8. **Classify** every row, separating production breakage from self-hosted, internal-only, duplicate, canceled, expected or test, staging or dev, monitor noise, or unknown.
9. **Cross-reference** best-effort and inline (no cross-source table). Before calling a finding new, search Linear for matching keys, titles, source URLs, and comments; link matches as already tracked, or mark tracking unknown. A cluster matching a cause documented in its runbook is already tracked: link the runbook. It matches only when every recognition signal of that cause fits; report a partial match as new and name the near-miss. Say when a link is inferential.
10. After the review, offer to propose each newly root-caused alert cluster as a runbook update; write it only after approval.

Link labels: `Datadog monitor: <monitor name>`, `Datadog logs: <env/service/symptom>`, `Datadog spans: <env/route/symptom>`, `Datadog trace: <trace id or route>`, `incident.io: <INC reference>`, `incident.io alert load: <escalation path or team>`, `Linear: <issue key>`, `Runbook: <slug>`.

## Output contract

One short scope line, then exactly these five tables in order: incident.io, incident.io alert load, Linear bugs, Datadog alerts, Datadog logs. No executive or narrative summary, event-centric view, summary or synthesis table, or separate deep-dive table; counts and classifications live inside the tables. An empty table keeps its heading plus `No rows found` or `No measurements found` and the scoped query. Unclear rows are marked `unclear` or `unknown/no measurements`, never dropped. Escape `|` inside log patterns and error messages; prefer a plain paragraph over fragile Markdown.

### incident.io

Query `incident_list` for the window (and team when known), including `summary`, `roles`, `custom_fields`, `timestamps`, `durations`, and `escalation_urgency` when supported. If visibility cannot be filtered server-side, keep only rows with `visibility` `public` or evidence of customer-facing impact.

| Incident | Severity / Status | Start / End / Duration | Impact | Linked Sources | Follow-ups / Notes |
| --- | --- | --- | --- | --- | --- |

`Incident` links the INC reference; `Start / End / Duration` uses reported, identified, and resolved times; `Impact` is grounded in the incident summary; empty link or follow-up cells say `none found`.

### incident.io alert load

Apply a dashboard URL's `escalation_path[one_of]` filter when available. Count alerts when the source returns them; otherwise count escalations or pages and say so in `Source / Notes`. Buckets are UTC: `working_hours` 09:00–18:00 Monday–Friday; `late_evening` 18:00–23:00 any day plus weekend daytime; `overnight` 23:00–09:00. One row per paged engineer (display name, or `Unassigned / no responder`), sorted by total descending, plus a final `All engineers` row when measurements exist. `Share` is the row total over the measured total.

| Engineer | Working Hours | Late Evening | Overnight | Total Alerts / Pages | Share | Source / Notes |
| --- | ---: | ---: | ---: | ---: | ---: | --- |

### Linear bugs

The Linear source inventory; a row can be classified non-production, duplicate, canceled, or no-action.

| Linear | Title | Summary | Owner | Status | Touched Last Week Because | Production Evidence | Classification | Counted? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |

- `Summary`: one operational sentence from the body, comments, and evidence; no fix guesses.
- `Owner`: assignee, else the owning team if clear, else `Unassigned`.
- `Touched Last Week Because`: `created`, `updated`, `completed`, or `open production bug`.
- `Production Evidence`: prod env, customer impact, incident, Datadog link, measured logs, spans, or errors, or `No measurements found`.
- `Classification`: `production/customer-impacting`, `internal-only`, `self-hosted`, `staging/dev`, `duplicate/canceled/no-action`, or `unclear`.
- `Counted?`: `yes` only when the bug label and production evidence support counting it as a fixed or open production bug.

### Datadog alerts

Every production alert or page cluster from the full sweep, including ones classified `expected/test`, `monitor noise`, or `unknown/no measurements`.

| Monitor / Page Signal | Env / Service | Count / Window | Why It Alerted | Trace / Span Evidence | Relevant Logs / Errors | Verdict | incident.io / Linear Link |
| --- | --- | ---: | --- | --- | --- | --- | --- |

- `Why It Alerted`: threshold, trigger condition, route, queue, status code, latency, or backlog signal.
- `Trace / Span Evidence`: representative trace or span links, error counts, latency, status codes, dependency spans.
- `Relevant Logs / Errors`: exception class and message, exact or normalized log message, failed job IDs, DB or downstream errors, retry exhaustion, validation failures.
- `Verdict`: `customer incident`, `confirmed bug`, `infra/dependency`, `expected/test`, `monitor noise`, or `unknown/no measurements`.
- `incident.io / Linear Link`: incident, Linear key, `Runbook: <slug>`, explicit disposition, or `none found`.

For API route and queue consumer errors, start from APM spans matching `operation_name:(http.server OR bullmq.consumer) status:error env:<prod-env>` (confirm the BullMQ operation name on a sample span), then narrow by service, resource, route, queue, status code, error type, or monitor window. For failed trace samples, query related logs and error records by trace ID, span ID, service, resource, env, and window; write `No measurements found` if none.

Before finalizing, compare the table against the full sweep: every production monitor title seen in the window appears or is explicitly excluded as non-prod.

### Datadog logs

A broad log-health pass, separate from the alert clusters but cross-linked. Query `status:error` for the window and production environments, clustered on the log `message` field and grouped by `service`, `env`, and `status`, sorted by count. Review at least the top 10 patterns, plus each environment's top pattern when one env or service dominates.

| Exact Log Pattern | Env / Service | Count / Share | Representative Error | Related Signal / Link | Disposition |
| --- | --- | ---: | --- | --- | --- |

- `Exact Log Pattern`: the exact clustered pattern or raw message, preserving wildcard syntax such as `[wildcard]...[/wildcard]`; never paraphrase.
- `Representative Error`: one short exact message, exception class, or log summary; no long stack traces.
- `Disposition`: `known incident`, `tracked bug`, `needs investigation`, `expected/test`, `monitor noise`, or `unknown`.

If a high-volume pattern maps to a failed API route or queue consumer, the matching alert row must include the trace, log, and error investigation. A high-volume pattern without an alert row stays here, marked `needs investigation` or `unknown`.
