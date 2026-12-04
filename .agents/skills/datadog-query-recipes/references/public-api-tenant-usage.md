# Public API tenant usage

Use when checking whether an org or project calls a public API route, for example legacy `/api/public/traces`, `/api/public/observations`, `/api/public/metrics` versus their `v2`/`v3` or `/api/public/otel/v1/traces` replacements (route tree: `web/src/pages/api/public/**`).

## Why correlation is needed

Public API auth (`web/src/features/public-api/server/apiAuth.ts`) puts tenant attributes on the `api-auth-verify` child span: `@langfuse.project.id` (project-scoped key target), `@langfuse.org.id`, and `@langfuse.org.plan` when present. The HTTP route is on the request root span (`http.path_group`, `http.route`, `http.target`, or `resource_name`). A single-span filter combining both, such as `@langfuse.project.id:<id> @http.path_group:/api/public/observations`, returns nothing.

## Per-tenant endpoint recipe

1. Aggregate auth spans for the tenant, grouped by `service`, `@langfuse.project.id`, and optionally a daily interval:

   ```text
   env:<env> @langfuse.org.id:<orgId> resource_name:api-auth-verify
   env:<env> @langfuse.project.id:<projectId> resource_name:api-auth-verify
   ```

2. Fetch representative matching spans with `search_datadog_spans` (include `langfuse.*`) and copy their `traceid` values.
3. Open those traces with `get_datadog_trace`, using `only_service_entry_spans: true` and `extra_fields: ["http.*", "next.*", "langfuse.*"]`.
4. Read the root span's route fields. ID routes may show the concrete ID in `http.target` or the normalized Next.js route (`/api/public/traces/[traceId]`).
5. For a global answer, repeat across prod environments and both Datadog sites.

Treat per-tenant results as sampled unless an unsampled metric or log carries tenant and route on the same event.

## Fleet-level endpoint volume

Without tenant scoping, aggregate request spans directly, by resource name or route facet:

```text
env:<env> service:web resource_name:"GET /api/public/observations*"
env:<env> service:web @http.route:/api/public/observations/[observationId]
```

If route facets and resource names disagree, inspect a few root spans before reporting.
