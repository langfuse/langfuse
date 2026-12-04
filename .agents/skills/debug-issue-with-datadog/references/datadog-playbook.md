# Datadog query playbook

Default to the broad sweep (APM spans, logs, metrics, monitors, incidents) on both Datadog MCP servers (`datadoghq.eu` and `datadoghq.com`) unless intake clearly localizes, and cluster before drilling in. The regional contrast is often the most informative finding: one PostHog incident's 23.5% EU versus 0.7% US error rate immediately ruled out PostHog Cloud as the global cause.

Services default to `worker` and `web` (`OTEL_SERVICE_NAME`); some deployments override to `langfuse`. Worker span resource names are job-specific, not the queue name (see `repo-debug-map.md`).

## 1. APM spans: find the failing handler

`aggregate_spans` first, starting from a shape like `service:worker resource_name:"process posthog-integration-project" status:error`, in this order:

1. Count by `env` (region split).
2. Count by `error.message` (primary classes).
3. Count by `(projectId, error.message)` (affected tenants per class). `projectId` is `@projectId` in log search and a span tag, depending on the instrumentation site.
4. p50, p95, p99 duration by region, which fingerprints timeouts versus crashes versus slow successes.

No results? Check the resource name (case-sensitive), that the window covers when it fired, and the site (the EU server only sees EU data).

For tenant-scoped public API usage, use `datadog-query-recipes/references/public-api-tenant-usage.md`: tenant tags and the route are on different spans.

## 2. Logs: what the handler said

Spans show which invocations failed; logs show the messages. Shapes: `service:worker env:prod-eu @projectId:<id> status:error`, `service:worker env:prod-eu "[POSTHOG]" status:error`.

Facets: `@projectId` or `@langfuse.project.id`; `@error.kind`, `@error.message`, `@error.stack` when Winston serialized an Error; `@queue` and `@jobName` when set by BullMQ instrumentation. For `ingestion-queue` and `otel-ingestion-queue`, use `analyze_datadog_logs` with grouping; raw matches are too noisy.

## 3. Metrics: confirm the trend

- `trace.bullmq.process.errors` and `trace.bullmq.process.duration`, filtered by `resource_name`, for per-queue health.
- `trace.http_request.errors` and `trace.http_request.duration` for `service:web`.
- ClickHouse `clickhouse.query.duration` and `clickhouse.memory_usage` come from the infra repo's ClickHouse integration, not the worker.
- Postgres `aurora.databaseconnections` and `aurora.deadlocks` for connection-limit or pool errors.

For an unfamiliar subsystem, `search_datadog_metrics` by name and pick the counter, gauge, and histogram.

## 4. Monitors and incidents

`search_datadog_monitors` shows what would have fired and its thresholds; a muted monitor on the affected subsystem is itself a finding. `search_datadog_incidents` for the window links incidents the reporter may not have mentioned.

## 5. RUM, only for user-facing symptoms

For "page broken" or "slow load": `search_datadog_rum_events` by `@view.url:` pattern, cross-referenced with `service:web` API errors at the same time.

## 6. Trace drill-down

Once a cluster is known, fetch one or two representative traces with `get_datadog_trace` to find where the throw originates, so the analysis can cite a file and line range.

## Traps

- Single-region results are not global.
- `error.message` can lie through wrappers: webhook URL validation (SSRF guard) rejections are logged as "DNS lookup failed".
- Errors existing does not mean monitors fired; check for muted monitors.

End the analysis with the Datadog UI URLs you queried on each site (`https://app.datadoghq.eu/apm/traces?query=...`, `https://app.datadoghq.com/apm/traces?query=...`).
