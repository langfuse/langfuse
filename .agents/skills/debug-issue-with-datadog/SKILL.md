---
name: debug-issue-with-datadog
description: |
  Use when investigating a production report, Linear or GitHub issue, incident,
  alert, or pasted error to find root cause from Datadog telemetry and Langfuse
  code.
---

# Debug issue with Datadog

For investigative work: find what is happening in production and where it lives in code. The deliverable is an analysis that makes the right patch obvious, not a patch. To implement a fix, use `backend-dev-guidelines` or the affected directory's `AGENTS.md`. Tickets in the "Make monitoring useful again" project expect this analysis format.

## Workflow

Read inputs, plan the sweep, read code, then write the analysis. Do not suggest patches before the data supports them.

1. **Intake:** extract every signal first ([`references/intake.md`](references/intake.md)). If intake names an alert (Datadog monitor ID or title, incident.io alert or INC, on-call page), read each monitor's runbook in the infrastructure repo (`runbooks/<slug>.md`). A documented cause resolves the investigation only when every recognition signal matches; a partial match is a new cause, so name the near-miss and run the sweep.
2. **Scope:** map the subsystem and window to Datadog filters and source files ([`references/repo-debug-map.md`](references/repo-debug-map.md)).
3. **Sweep:** run the broad sweep in [`references/datadog-playbook.md`](references/datadog-playbook.md) on both Datadog sites, regional disparity first; it usually rules whole hypotheses in or out. Reusable tenant, public API, and queue query shapes live in `datadog-query-recipes`.
4. **Cluster:** group by `(projectId, error.message)` or `(error.type, error.message)` and treat each cluster as its own hypothesis; Langfuse incidents commonly have several coexisting root causes.
5. **Map to code:** for each cluster, read the handler and cite files and line ranges that confirm or refute it.
6. **Write** the analysis with [`references/output-template.md`](references/output-template.md). If the data is thin, say so and state what would confirm each hypothesis; never invent root causes.
7. **Deliver** in chat unless the user named another destination. If the investigation was alert-anchored, offer to propose the established cause as an update to the monitor's runbook.

## Related skills

- ClickHouse findings (memory ceilings, JOIN spills, slow queries): `clickhouse-best-practices`.
- Backend layout, queue contracts, instrumentation patterns: `backend-dev-guidelines`.
