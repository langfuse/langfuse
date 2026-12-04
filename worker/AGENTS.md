# Agent Guidelines for `worker`

- Queue processors must be idempotent, preserve metrics/tracing in `workerManager`, and gate new consumers behind explicit env flags in `src/app.ts`. Sharded queues also require updates in `src/queues/workerManager.ts`, `../web/src/pages/api/admin/bullmq/index.ts`, and `../web/src/__tests__/test-utils.ts`.
- Ingestion performance: avoid redundant `JSON.parse` calls in ingestion pipelines; parse each JSON subset once.
- OTEL durable writes (`processRustOtelEvents.ts`) reach storage, queues, and ClickHouse only through injected write interfaces (`RustOtelWrites`, `EvalWrites`, `MediaWrites`).
- Automatic evaluation scheduling (`fetchEvalRules.ts`, `scheduleEvals.ts`): create dependencies once per batch, match transcript rules even if observation scheduling fails, pass original event start time, and keep prompt experiments root-span-only for observation rules and excluded from transcript recording.
- Trace/events dispatch: read `src/features/traceDispatch/README.md` before changing Redis recording/ack state. Failed event streams must not assemble a partial final trace.
- Topics: read `src/features/topics/README.md` before changing extraction, fitting, scheduling, costs, or retries.
- Audit log relay (`src/features/audit-log-relay/index.ts`) deletes `audit_log_staging` rows only after ClickHouse acknowledges the insert and coordinates replicas via a Redis lease.
- `ClickhouseWriter`: use `shutdownAll()` to drain all three singletons; native writers always omit `event_bytes` (relying on ClickHouse DEFAULT).
- Keep `evalExecutionMetrics.ts` aligned with `packages/shared/src/server/evals/codeEvalDispatcherTypes.ts`.
- Keep tests order-independent; before enabling `isolate: false`, restore timers, stubs, spies, listeners, and module state in `afterAll`, and verify with `--sequence.shuffle.files --maxWorkers=1` across two seeds.
- Changes to `src/features/blobstorage/` should be checked against published blob storage export docs for field/unit parity.
