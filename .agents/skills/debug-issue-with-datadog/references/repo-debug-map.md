# Repo debug map: subsystem to code to Datadog filters

## Worker async jobs

Queue files are in `worker/src/queues/`. Handlers wrapped in `instrumentAsync` get job-specific span names (list them with `rg -n 'name: "process ' worker/src/queues`); the rest use the BullMQ default span, found with `service:worker operation_name:bullmq.process bullmq.queue:<queue-name>` (confirm the operation name on a sample span). Queue inventory, shard naming, and metric recipes: `datadog-query-recipes/references/queue-consumers.md`.

| Subsystem | Handler | Span `resource_name` | Log prefix |
| --- | --- | --- | --- |
| PostHog integration | `worker/src/features/posthog/` | `process posthog-integration-project` | `[POSTHOG]` |
| Mixpanel integration | `worker/src/features/mixpanel/` | `process mixpanel-integration-project` | `[MIXPANEL]` |
| Blob storage export | `worker/src/features/blobstorage/` | `process blob-storage-project` | `[BLOB INTEGRATION]` |
| Data retention | `worker/src/features/batch-data-retention-cleaner/` | `process data-retention-project` | |
| Event propagation | `worker/src/features/eventPropagation/` | `process event-propagation` | |
| Cloud usage metering (cloud-only) | `worker/src/ee/` | `process cloud-usage-metering` | |
| Free-tier usage threshold | `worker/src/ee/usageThresholds/` | `process cloud-free-tier-usage-threshold` | |
| Single-event ingestion | `worker/src/services/IngestionService/` | BullMQ default | |
| OTel ingestion | `worker/src/features/otel-ingestion/` | BullMQ default | |
| Evaluation execution | `worker/src/features/evaluation/` | BullMQ default | |
| Batch export | `worker/src/features/batchExport/` | BullMQ default | |
| Webhook delivery | `worker/src/queues/webhooks.ts` | BullMQ default | |

## Web

| Subsystem | Code | Filter |
| --- | --- | --- |
| Public REST API | `web/src/pages/api/public/**` | Request span `service:web resource_name:"GET /api/public/<path>"`; tenant on the `api-auth-verify` span (`datadog-query-recipes/references/public-api-tenant-usage.md`) |
| tRPC procedures | `web/src/server/api/routers/**` | `service:web resource_name:"POST /api/trpc/<router>.<proc>"` |
| API key verification | `web/src/features/public-api/server/apiAuth.ts` | `verifyAuthHeaderAndReturnScope` spans |
| Stripe billing | `web/src/ee/features/billing/server/stripe/stripeBillingService.ts` | `instrumentAsync` spans named after the method |

## Shared layers (often the real cause)

| Layer | Location | Common failure modes |
| --- | --- | --- |
| ClickHouse | `packages/shared/src/server/clickhouse/`, `packages/shared/src/server/repositories/` | OOM (`Code: 241`), buffer cancel (`Code: 734`), JOIN spills, slow queries on un-pre-filtered traces |
| Prisma | `packages/shared/src/db.ts` and feature repos | `connection pool timeout` (the worker's `connection_limit` is set in its connection string), N+1 queries |
| Queue contracts | `packages/shared/src/server/queues.ts` | wrong queue name, missing schema validation |
| Logger and instrumentation | `packages/shared/src/server/logger.ts`, `packages/shared/src/server/instrumentation/index.ts` | logs dropped by a wrong `LANGFUSE_LOG_LEVEL`; span missing because the handler skips `instrumentAsync` |
| Webhook URL validation | `packages/shared/src/server/webhooks/validation.ts` | SSRF-guard rejections that look like DNS errors |
| Encryption | `packages/shared/src/encryption/` | bad keys produce 403/auth-style failures that masquerade as upstream errors |

## Symptom to first files

- **"403 from upstream":** the integration credentials tables in Postgres (`PostHogIntegration`, `BlobStorageIntegration`, `WebhookConfig`) and the encryption layer.
- **"Timeout":** the upstream SDK's timeout default and the handler's flush or batch size; worker jobs are long-running but SDKs are not.
- **"DNS lookup failed":** distinguish real DNS from a webhook-validation rejection; the wrapping is deliberately misleading.
- **"Cannot write to canceled buffer" (ClickHouse):** the stream was not aborted when the downstream consumer threw; look for an `AbortController` threaded through the handler.
- **"Connection pool timeout" (Prisma):** per-row `findFirst()` exhausts the worker pool; check whether the integration row could be cached in closure scope.
- **"memory limit exceeded" (ClickHouse):** unbounded JOINs without a pre-filter CTE, especially in analytics integrations.
- **"Header overflow":** Node's default 80 KB HTTP header ceiling; raise `--max-http-header-size` for the worker or replace the SDK's HTTP client.

Before recommending a patch, confirm it is not already merged or in flight: Linear attachments, recent `git log` on the handler path, and open PRs touching the file.
