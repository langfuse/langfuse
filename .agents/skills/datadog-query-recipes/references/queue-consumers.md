# Queue consumers

Use when asked which queues exist, whether a consumer runs, how much work a queue has, or how to query processor spans.

## Source of truth

- Queue and job names: `packages/shared/src/server/queues.ts` (`QueueName`, `QueueJobs`); producers and shard naming: `packages/shared/src/server/redis/*.ts`.
- Sharded queues: `worker/src/queues/shardedQueueRegistry.ts`. Shard 0 uses the base name; other shards append `-1`, `-2`, and so on.
- Consumer registration and gates: `worker/src/app.ts` and `worker/src/env.ts` (`QUEUE_CONSUMER_*_IS_ENABLED`, plus Stripe, cloud-region, and feature gates for some queues). One gate can register several queues or every shard.
- Rates and wait/processing time: `worker/src/queues/workerManager.ts`; depth and DLQ age: `worker/src/features/queue-metrics-runner/index.ts`; BullMQ tracing: `worker/src/instrumentation.ts`.

## Consumer spans

```text
env:<env> (service:worker OR service:worker-cpu) operation_name:bullmq.process resource_name:"*otel-ingestion-queue*"
```

The wildcard covers shard suffixes; `resource_name` can be `process <queue>` or `Worker.run <queue>`, and `bullmq.queue:<queue>` also works. `weekly-production-review` uses `bullmq.consumer` as the operation name, and facet names differ between sites, so confirm both on one sample span first. Handlers wrapped in `instrumentAsync` also have domain resource names; list them with `rg -n 'name: "process ' worker/src/queues`. Group by `resource_name`, queue facet, status, `error.type`, or `messaging.bullmq.job.input.projectId` when the processor sets it.

## Queue metrics

The base name is `convertQueueNameToMetricName(queueName)`: `langfuse.queue.` plus the queue name with hyphens as underscores and a trailing `_queue` removed (`otel-ingestion-queue` → `langfuse.queue.otel_ingestion`, `trace-upsert` → `langfuse.queue.trace_upsert`).

```text
<base>.depth{env:<env>,type:waiting|failed|active}
<base>.rate{env:<env>,type:request|failed|error|stalled}
<base>.time_distribution{env:<env>,type:wait|processing}
<base>.dlq_oldest_age{env:<env>}
```

- `WorkerManager` emits `.rate` and `.time_distribution`. Non-sharded queues have no `shard` tag; a sharded worker uses the base metric name with `shard` set to the physical queue name, and never emits `shard:all`.
- `QueueMetricsRunner` emits `.depth` and `.dlq_oldest_age` only for queues with a worker registered in that process: one series per registered shard plus `shard:all` for sharded queues. Each interval only one of the workers consuming the same queues polls, so `task_arn` changes between points. **Aggregate with `max`, never `sum` across tasks.**
- `.depth{shard:all}` is the sum of registered shards; if some polls fail it is scaled by `registered / successful`. `.dlq_oldest_age{shard:all}` is the max of successful polls, with failures omitted, not extrapolated.
- `langfuse.queue.clickhouse_writer.*` is not BullMQ: it describes the in-memory buffers and flushes of `worker/src/services/ClickhouseWriter/index.ts`. Exclude it from consumer checks.

## Is a consumer running?

1. Queue depth for waiting, failed, and active.
2. `rate{type:request}` for recent processing.
3. BullMQ processor spans on `worker` and `worker-cpu`.
4. Worker logs for the queue name or processor log prefix.
5. If all are empty, check the consumer gate and feature gates in `worker/src/app.ts`.

Missing depth metrics can mean no worker registered for that queue, queue metrics disabled, or data on the other Datadog site.
