---
name: datadog-query-recipes
description: |
  Use when measuring Langfuse production telemetry in Datadog: tenant or API
  usage, queues, spans, logs, or metrics across prod regions. Pair with
  debug-issue-with-datadog for root cause.
---

# Datadog query recipes

Use when the main work is finding the right Datadog data path. Before querying, load the Datadog MCP guidance for the domain (traces, logs, metrics, visualizations).

## Scope and sites

Unless the user narrows it, cover all four production environments:

| `env` | Primary Datadog site |
| --- | --- |
| `prod-eu` | EU, `datadoghq.eu` |
| `prod-jp` | EU, `datadoghq.eu` |
| `prod-us` | US, `datadoghq.com` |
| `prod-hipaa` | US, `datadoghq.com` |

The site mapping is a starting point, not proof. Before reporting "No measurements found": check the window and the spelling of `env`, `service`, and route; facet `env` and `service` on the same site; then run a small count on the other site.

Services: `web` (UI and API), `web-ingestion` (ingestion routes), `web-iso`, `worker`, `worker-cpu`, `ai-gateway`. Start HTTP routes on `service:web` or `service:web-ingestion`, queue consumers on `(service:worker OR service:worker-cpu)`.

## Workflow

1. Identify the entity and signal: tenant, org, or project ID, route, queue, service, error class, or metric.
2. Read only the relevant reference:
   - Public API tenant or legacy endpoint usage: [`references/public-api-tenant-usage.md`](references/public-api-tenant-usage.md)
   - Queues, consumers, and queue metrics: [`references/queue-consumers.md`](references/queue-consumers.md)
   - Scheduled-export staleness (blob, PostHog, Mixpanel): [`references/export-staleness.md`](references/export-staleness.md)
3. Aggregate first (by env, service, route, queue, project, org, status, or error); fetch raw spans, logs, or traces only after aggregation finds the cluster.
4. For tenant-specific HTTP usage, correlate by trace: tenant tags and route tags live on different spans.
5. For research anchored to a named alert or monitor, read its runbook in the infrastructure repo (`runbooks/<slug>.md`) first.

## Other skills

- Root cause and patch recommendations for an issue, incident, or monitor: `debug-issue-with-datadog`.
- Weekly overview of production bugs, pages, and incidents: `weekly-production-review`.
- Tracker writes only when the user asks: `linear-agent-writes`.

## Output

Report the sites and `env` values covered, time windows, core filters or metrics, the result (count, rate, latency, queue depth, trace sample, or "No measurements found"), sampling or missing-data caveats, and Datadog links or trace IDs that let a human rerun the query.
