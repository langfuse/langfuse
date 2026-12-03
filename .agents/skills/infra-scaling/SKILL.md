---
name: infra-scaling
description: Use when tuning or reviewing Langfuse web, web-iso, or web-ingestion autoscaling in langfuse/infrastructure, including RPM targets, bounds, task counts, and cost versus latency.
---

# Langfuse infra scaling

Scope: `web-ingestion`, `web`, and `web-iso` autoscaling in `langfuse/infrastructure`. Aim for the smallest reliable footprint that keeps latency, errors, CPU/memory headroom, event-loop health, and burst capacity acceptable; idle overprovisioning and missing headroom are both problems. Every recommendation says which side of the tradeoff it favors and why. Always read live values; never reuse remembered ones.

## Rules

- Keep `web_ingestion_cpu = 2048` unless the user overrides it: these Node.js containers reserve one CPU for the event loop and one for background work.
- `*_instances` is the autoscaler minimum (`min_capacity = var.instances`); `max_capacity = instances * *_autoscaler_max_capacity_multiplier`. Keep prod web-ingestion at a minimum of `3`; `3` is also acceptable for prod `web` and `web-iso` when no higher HA, isolation, enterprise, or compliance floor is intended.
- If a service usually sits at its minimum, raising RPM targets saves nothing. Lower the minimum (after confirming the floor is not intentional) and raise the max-capacity multiplier to keep the old burst ceiling. Example: prod-hipaa `web_instances` was an accidental floor of `20` with multiplier `1`; set `3` with multiplier `7` (max `21`); `web_iso_instances` `40` × `1` became `3` × `14` (max `42`).
- For `web` and `web-iso`, never lower RPM per container just because latency is high. Inspect full traces first: if ClickHouse child spans dominate the root span, latency is database-bound and RPM changes do not reduce query cost or duration; investigate query shape or ClickHouse capacity instead. A reverted 2026 PR lowered `web-iso` RPM targets before traces showed ClickHouse queries taking the whole 10–16 s request.
- ClickHouse-bound p99 does not by itself block reducing an accidental idle floor when snappy routes and container-local health are green; document it as a separate query-path risk and keep route-level and event-loop monitoring in the rollout notes.
- Lower the RPM target or raise min capacity only when snappy routes are slow without dominant DB spans and event-loop delay or CPU rises with per-container RPM.
- If CPU is low and ingestion latency and errors are healthy, prefer a higher `web_ingestion_autoscaler_rpm_target` or a narrower boundary.
- Boundaries: prefer `0.3` when fluctuation matters (widening lowers the scale-down and raises the scale-up threshold); use `0.2` only on evidence that scale-down is too slow or on request; avoid `0.1` in prod and normalize accidental narrower prod boundaries to `0.3` when the goal is less churn.
- Be conservative in `prod-jp`: normal traffic may sit at the HA floor, but spikes can be sharp.
- Every target or boundary change updates the dashboard markers, computed with `tofu console`, never mental math (Terraform float behavior can be off by one).

## Implementation facts

- Scaling values: `terraform/environments/services/env-prod-*.tfvars`; dashboard markers: `terraform/environments/monitoring/env-prod-*.tfvars`; autoscalers: `terraform/environments/services/{web_ingestion,web,web_isolated}.tf` and `terraform/modules/{ecs_service,ecs_autoscaler}/resources.tf`.
- Thresholds: scale up at `rpm_target + ceil(rpm_target * rpm_boundary)`, down at `rpm_target - ceil(rpm_target * rpm_boundary)`.
- web-ingestion: `autoscaler_up_eval_periods = 1`, `autoscaler_step_size = 2`, default scale-down evaluation periods `5`; scale-up adds 2 tasks, scale-down removes 1. web-iso: `autoscaler_up_eval_periods = 1`, `autoscaler_step_size = 2`.
- Only web-ingestion weights RPM by processed bytes.

## Workflow

1. Read current values: `rg -n "web_ingestion_instances|_autoscaler_rpm_target|_autoscaler_rpm_boundary|_autoscaler_max_capacity_multiplier" terraform/environments/services/*.tfvars`.
2. Gather 7 days of production evidence (load the Datadog metrics skill first). Datadog US serves `prod-us` and `prod-hipaa`; EU serves `prod-eu` and `prod-jp`. Use exact target-group filters: `targetgroup/${env}-web-ingestion/*`, `targetgroup/${env}-web/*`, `targetgroup/${env}-web-iso*/*`; broad `web-*` filters mix services.

   ```text
   avg|max:aws.ecs.cpuutilization{servicename:<env>-web-ingestion,environment:<env>}.rollup(avg|max,60)
   max:aws.ecs.service.running{servicename:<env>-<svc>,environment:<env>}.rollup(avg,60)
   sum:aws.applicationelb.request_count_per_target{environment:<env>,targetgroup:<filter>}.as_count().rollup(sum,60)
   sum:aws.applicationelb.processed_bytes{environment:<env>}.as_count().rollup(sum,60)
   p95|p99:trace.http.server{resource_name:post_/api/public/ingestion,service:web-ingestion,env:<env>}.rollup(avg,300)
   sum:trace.http.server.errors{resource_name:post_/api/public/ingestion,service:web-ingestion,env:<env>}.as_count().rollup(sum,300)
   ```

   Ingestion's weighted per-container load is `(request_count_per_target + processed_bytes * 0.000005) / running_tasks`.

   For `web` and `web-iso` (`<svc>`), compare request count per target with running tasks to see whether the service is floor-bound, and check event-loop delay and route-level latency rather than service-wide p99 (public traces and observations routes are intentionally heavy):

   ```text
   avg|max:runtime.node.event_loop.delay.max{env:<env>,service:<svc>}.rollup(avg|max,60)
   max:runtime.node.event_loop.delay.count{env:<env>,service:<svc>}.as_count().rollup(sum,60)
   p95:trace.http.server{(resource_name:get_/api/auth* OR resource_name:post_/api/auth*) AND service:web AND env:<env>}.rollup(avg,300)
   p99:trace.http.server{env:<env> AND service:web AND resource_name:get_/api/trpc/dashboard*}.rollup(avg,300)
   ```

   When latency looks bad, load the Datadog traces skill: search `env:<env> service:web-iso @duration:>5000000000`, open traces with `db.*`, `ch.*`, `http.*`, `peer.*`, `langfuse.*` fields, and aggregate `resource_name:"clickhouse - query"` duration percentiles. Sub-ms Redis and auth spans next to multi-second ClickHouse spans mean container count will not fix it.
3. Choose the adjustment using the rules above.
4. Compute markers in a temp dir: `printf '2000 + ceil(2000 * 0.3)\n2000 - ceil(2000 * 0.3)\n' | tofu console`, once per target/boundary pair.
5. Edit only the relevant service and monitoring tfvars.
6. Validate with `tofu fmt -check <changed .tfvars>` and `git diff --check`. Run a full plan only with credentials and workspace setup or on request; otherwise Atlantis plans the PR.
7. Summarize in chat: final target, boundary, markers, min, max, and CPU per changed region; a table with one row per reviewed region and container (`Region`, `Container`, `Recommended change` or `No change`, `Reasoning` citing the deciding evidence and the cost/performance tradeoff); the Datadog evidence; and the checks run, including whether a plan was skipped.
8. For a concrete scaling change, create or update a PR with the recommendation, validation, and rollout risks, and return its URL; if that fails, report the blocker and give the exact PR body.
