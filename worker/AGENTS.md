# Agent guidelines for `worker`

## Read first

- Topics extraction, model configuration, fitting, scheduling, persistence, costs or retries: `src/features/topics/README.md` (lifecycle and recovery contracts).
- OTEL ingestion writers, `event_bytes` sizing, the replay harness and the Rust shadow run (`withOtelShadow`, `OtelShadowRowVerifier`): `src/features/otel-ingestion/README.md`.
- Trace-dispatch recording, Redis state, dispatch or metrics: `src/features/traceDispatch/README.md`. Preserve ingestion error boundaries and revision-guarded enqueue acknowledgement.

## Invariants

- Curated dashboard chart and Markdown definitions resolve from code in the shared DashboardService; the worker never persists them. `src/scripts/upsertLangfuseDashboards.ts` registers only the classic catalog and the Home dashboard row; project-owned copies are created on clone or edit.
- Automatic eval scheduling in OTel ingestion (`src/features/evaluation/fetchEvalRules.ts`, `scheduleEvals.ts`), prompt-experiment telemetry included:
  - create scheduler dependencies once per batch;
  - match transcript rules while scheduling observation evals, even when observation scheduling fails;
  - buffer a span only after its events write returns the serialized byte length, and flush the buffer after the batch;
  - pass the original event start time; normalized evaluation observations do not contain it;
  - prompt experiments select observation rules only on their root span, and transcript recording keeps Topics' exclusion of internal environments, prompt experiments included;
  - manual observation batches keep their scheduler and execution-mode semantics; the direct internal writer keeps its root-only ready callback.
- Events dispatch (`src/features/eventsDispatch/`): new names say events-dispatch; the Redis maps keep their `trace-dispatch` names.
- Sharding a queue: update `src/queues/shardedQueueRegistry.ts`, `web/src/pages/api/admin/bullmq/index.ts` and `web/src/__tests__/test-utils.ts` together; no test checks that they agree.
- In-app-agent lifecycle values are shared constants (`tunables`), not env vars, so web and worker cannot diverge.
- Avoid extra `JSON.parse` calls in the ingestion pipeline: payloads can be very large, so parse each JSON subset once.
- Changes to `src/features/blobstorage/` (export pipeline, enrichment, field additions, latency units): compare with the published docs ([export to blob storage](https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage), [export fields](https://langfuse.com/docs/api-and-data-platform/features/blob-storage-export-fields)) and report discrepancies.

## Tests

- Before enabling vitest `isolate: false`, make every file restore its timers, environment/global stubs, spies, listeners, mutable module state, and pending work in `afterAll`. Delete only its own database rows and Redis keys; close private clients while keeping reused singletons open. Module mocks need an explicit reset contract or file isolation.
- Verify reused workers with at least two recorded shuffle seeds and one worker (`--sequence.shuffle.files --sequence.seed=<seed> --maxWorkers=1`). Order-dependent failures must stay red; fix the leak without retries or wider timeouts.
