# Agent Guidelines for `worker`

## Purpose

- Background job processor built on Express + BullMQ.
- Owns queue consumers, async processors, and operational scripts.

## Maintenance Contract

- Update this file in the same PR when entry points, commands, or contracts
  change. Queue-contract changes usually need `../packages/shared/AGENTS.md`
  too.

## High-Signal Entry Points

- Managed dashboards: `src/scripts/upsertLangfuseDashboards.ts` registers the classic catalog and Home dashboard row. New curated chart/Markdown definitions are resolved directly from code by the shared DashboardService; the worker does not persist them. Project-owned copies are created on clone or edit.
- Worker registration/lifecycle: `src/queues/workerManager.ts`
- Queue processors: `src/queues/*`
- Cloud exports: `src/queues/coreDataS3ExportQueue.ts` lists the tables read by
  the daily S3 export. Retire a reader across all workers before dropping its
  table. A failed table read fails the export job. Live Stripe metering runs
  independently in `src/ee/cloudUsageMetering/handleCloudUsageMeteringJob.ts`.
- Feature processors: `src/features/*`
- Topics: `src/features/topics/processTopicsExecution.ts` and `src/features/topics/nightlyRefit.ts`, which fits each rule's continuous map daily at `LANGFUSE_TOPICS_NIGHTLY_REFIT_HOUR_UTC` plus a per-project offset. A published rule refit queues `src/features/topics/windowAssignment.ts` on `topic-assignment-queue`, which assigns the rest of its window to the new map in day slices and resumes from the job's saved progress. Before changing extraction, model configuration, fitting, scheduling, persistence, costs or retries, read `src/features/topics/README.md` for lifecycle and recovery contracts.
  - A project pause stops automatic intake and scheduled fits. Explicit snapshots and manual refits still require configured, unblocked models and must never turn intake back on.
- OTEL event processing: `src/features/otel-ingestion/processOtelEvents.ts`; the OTEL queue calls this after its legacy persistence path for event normalization, evaluation scheduling, direct events-table writes, and trace-dispatch recording. Keep the downloaded byte count for telemetry. Use the post-masking JSON size before media extraction for span serialization. Large or media-processed legacy batches check the remaining strings in each trace upload separately.
- Automatic evaluation scheduling: OTel ingestion, including prompt-experiment telemetry, uses
  `src/features/evaluation/fetchEvalRules.ts` and `scheduleEvals.ts` for both
  observation and transcript rules. Create scheduler dependencies once per batch.
  Match transcript rules while scheduling observation evals, including when
  observation scheduling fails, and buffer a span only after its events write
  returns the serialized byte length. Flush that buffer after the batch. Pass
  the original event start time; normalized evaluation observations do not
  contain it. Manual observation batches keep their existing
  scheduler and execution-mode semantics.
  Prompt experiments select observation rules only on their root span. Transcript
  recording preserves Topics' exclusion of internal environments, including prompt
  experiments. The direct internal writer retains its root-only ready callback.
- Trace dispatch: `src/features/eventsDispatch/trace/dispatcher.ts` and `src/features/eventsDispatch/trace/recording.ts`. Both domains run on the shared dispatcher pipeline (`src/features/eventsDispatch/dispatcher.ts`), recording body (`src/features/eventsDispatch/recording.ts`), and Redis key layout and Lua scripts (`src/features/eventsDispatch/readiness.ts`). Both domains run the same Lua script text, so fork a script for one domain rather than editing the shared one. Read `src/features/eventsDispatch/README.md` before changing recording/Redis state, dispatch or metrics. Preserve ingestion error boundaries and revision-guarded enqueue acknowledgement. The dispatcher enqueues ready traces only to `events-dispatch-queue`.
- Session recording: `src/features/eventsDispatch/session/`. Ingestion selects sessions only for projects on `LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS` with an active `session_transcript` rule (the shared `sessionEvalsProcessingGate.ts`, built on `createProcessingGate.ts` like the trace evals gate and cleared by `invalidateProjectEvalConfigCaches`, fail closed), samples on the session ID, and skips session IDs over 200 characters. Projects off the allowlist are sampled only at `LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL` (default 0) and record the marker from `src/features/eventsDispatch/session/experiment.ts`, never a rule ID; the consumer reads and assembles marker sessions and ends them as `built`, without storing a transcript or enqueueing an eval, and a job of only marker sessions runs at a lower queue priority than trace and real session jobs. Session rules are `fetchEvalRules`' `sessionTranscriptRules`, fetched with the batch's other rules; each span's `sessionActivity` goes to `scheduleEvals.ts` beside its `traceActivity`. Like trace activity, every accepted span of an admitted session records its rule IDs, or `[]`, with its serialized bytes; on the Rust path native weighs every row of a session that passes the same sampling check with `estimated_dispatch_bytes`, tool columns included, so the `?? 0` fallback in `processRustOtelEvents.ts` records 0 bytes only if a caller's session admission ever diverges from that check. `recordSessionActivity` (`src/features/eventsDispatch/session/recording.ts`) is the flush sink.
- Events dispatch: `src/features/eventsDispatch/`, consumed only on worker-cpu, enabled by `LANGFUSE_EVENTS_DISPATCH_ENABLED`; a failed stream must not assemble its partial final trace. It routes each trace's recorded rule IDs to consumers by evaluator type (`src/features/eventsDispatch/trace/routing.ts`), reads ClickHouse only for routed traces, stores the transcript once and enqueues one job per consumer; consumers resolve their rule definitions themselves. The trace-transcript-eval consumer schedules LLM-as-a-judge and decision-model executions from the stored object key on `llm-as-a-judge-execution-queue`, and code evaluator executions on `code-eval-execution-queue` with the same trace-transcript payload. Topics is unchanged and still receives only the project, trace, and revision. Per-trace failures return to the `{trace-dispatch:N}` maps via `RESTORE_RECORDING_SCRIPT` (backoff 5/15/45 min, then dropped); a failed read retries the whole job once. Session jobs (`src/features/eventsDispatch/session/consumer.ts`) read all their sessions from `events_full` in one streamed query over each session's recorded bounds plus 2 minutes, and stop collecting a session's rows past 10,000 rows or 50 MiB, counting it as too large; as for traces, the dispatcher skips sessions whose estimated bytes exceed 50 MiB and packs jobs to 64 MiB. A failed read throws, so the whole job retries once, as for traces. Each session stores one transcript, without rows of internal environments, under the session prefix and enqueues a `session-transcript` eval per active session rule; a failed store or enqueue returns the session to the `{session-dispatch:N}` maps via `RESTORE_RECORDING_SCRIPT` (backoff 5/15/45 min, then dropped). `transcriptCleaner.ts` deletes stored transcripts older than three days when `LANGFUSE_EVENTS_DISPATCH_TRANSCRIPT_CLEANER_ENABLED=true`. New names use events-dispatch; the Redis maps keep trace-dispatch.
- Blob storage export: `src/queues/blobStorageIntegrationQueue.ts` runs project exports (`handleBlobStorageIntegrationProjectJob.ts`) and organization audit log exports (`handleBlobStorageIntegrationOrgJob.ts`) by job name; both share the run lifecycle in `src/features/blobstorage/exportRun.ts`.
- Audit log relay: `src/features/audit-log-relay/index.ts` moves Postgres `audit_log_staging` rows into ClickHouse `audit_logs`, deleting them only after ClickHouse acknowledged the insert. It starts where audit logs are licensed (`isEnterpriseLicenseAvailable`: Cloud, or a self-hosted enterprise or government key), the same condition under which web stages events. One worker task keeps the Redis lease and relays; the others check for a free lease every half lease TTL, so run count does not grow with the number of tasks. Rows whose payload fails the staging schema stay with `failed_at` set and are retried after 10 minutes. A claim too large for Prisma to return halves the batch size (at most three times, 5,000 down to 625); each relayed batch that comes back non-full doubles it back.
- Evaluation terminal-outcome classification: `src/features/evaluation/evalExecutionMetrics.ts`. Keep it aligned with shared code evaluator dispatcher error codes and user-visible error mapping.
- Service layer: `src/services/*`
- `ClickhouseWriter.getInstance()` queues JSON rows and `getNativeInstance()` queues opaque `PreparedEvent` handles for `events_full`. Use `shutdownAll()` to drain both singletons. `IngestionService.writeEventRecord()` returns the accepted post-overflow row, including `event_bytes` in legacy sizing mode. Trace-dispatch recording reuses that estimate or measures JSON size only when enabled, to preserve its read-capacity guard. When v4 event writes are enabled, startup detects the `events_full` `byteSize` DEFAULT with `DESCRIBE TABLE` before queue consumers load. TypeScript writers use the DEFAULT only when confirmed; otherwise they preserve legacy estimates. Detection failures warn and continue. The mode stays fixed until restart. Native always omits `event_bytes` and requires the migration.
- Rust addon (`@langfuse/native`): telemetry init and the startup hello call live in `src/initialize.ts`, the health probe call in `src/api/index.ts`. Native code records its own metrics and logs; see `../packages/native/AGENTS.md`.
- Tests: `src/__tests__/*`, `src/queues/__tests__/*`
- Use `*.unit.test.ts` for service-independent tests with Vitest imports. Run them with `pnpm --filter worker run test:unit` after building shared. Keep native, service, and Vitest module-mock tests in `*.test.ts`. Unfiltered `test` and `test:exclude-llm-connections` split files between Bun and Vitest. Filters use Vitest only.
- Live provider suites need the `LANGFUSE_LLM_CONNECTION_*` keys and run in CI's `test-worker-llm-connections` job (not on fork pull requests, which get no secrets), each behind its own path filter in `../.github/ci-paths.yml`: `test:llm-connections-only` and `test:topics-llm-providers` (Topics summary and naming requests, `src/features/topics/llm/`). `test:exclude-llm-connections` skips both.
- Direct-event replay: `pnpm --filter worker run test:otel-replay` compares the original TypeScript, early-media TypeScript, and early-media Rust paths from identical raw S3 JSON through the production OTEL queue and their production writers into isolated ClickHouse tables, including retained legacy writes in dual-write mode. Setup and scope: `src/features/otel-ingestion/README.md`.
- `pnpm --filter worker run typecheck` uses Bun. The worker build still uses `tsc`.
- Native codec checks: `pnpm --filter worker run test:native-codec` selects
  `nativeCodec` suites. Build the addon first; the command requires ClickHouse
  whenever the live parity suite is present.

## Shared Package Imports

- Prefer `@langfuse/shared/src/server` in worker runtime code for queue
  helpers/contracts, repositories, logger/instrumentation, Redis/ClickHouse
  helpers, auth helpers, and other shared backend services.
- Use `@langfuse/shared` for cross-runtime types, schemas, domain contracts,
  model-pricing helpers, and other frontend-safe utilities.
- Use `@langfuse/shared/src/db` only when worker code or tests need direct
  Prisma access.
- Use narrower subpaths such as `@langfuse/shared/src/env` or
  `@langfuse/shared/encryption` when you specifically need those focused
  helpers instead of the broader barrels.
- See `../packages/shared/AGENTS.md` for the full shared export map and what
  each entrypoint contains.
- For the higher-level platform topology across web, worker, Postgres,
  ClickHouse, Redis, and S3, also read the architecture handbook:
  [langfuse.com/handbook/product-engineering/architecture](https://langfuse.com/handbook/product-engineering/architecture)
  with source markdown in
  `../langfuse-docs/content/handbook/product-engineering/architecture.mdx`
  (GitHub mirror:
  [architecture.mdx](https://github.com/langfuse/langfuse-docs/blob/4188c1ba453240c90a763a8067ef442d68839323/content/handbook/product-engineering/architecture.mdx#L4)).

## Queue Playbook (Add/Change Queue Processor)

1. Update queue schemas/contracts in `../packages/shared/src/server/queues.ts`
   if payload or queue type changes.
2. Update queue accessors/helpers in
   `../packages/shared/src/server/redis/*` when needed.
3. Implement/update processor in `src/queues/*`.
4. Register/gate worker in `src/app.ts` (env flags, concurrency, limiter).
5. Whether to add a test follows root [`AGENTS.md`](../AGENTS.md). Place a warranted test in `src/__tests__/*` or `src/queues/__tests__/*`.

- If a queue is sharded, also update shard-aware resolution in
  `src/queues/workerManager.ts`,
  `../web/src/pages/api/admin/bullmq/index.ts`, and
  `../web/src/__tests__/test-utils.ts`.

## Processor Conventions

- Keep queue handlers idempotent where possible.
- Preserve metrics/tracing patterns in `workerManager` and queue processors.
- Prefer explicit env-flag gating in `src/app.ts` for new consumers.
- Keep queue payload parsing/schema validation centralized in shared contracts.

## In-App Agent Runtime

- Halo automations: `src/features/in-app-agent/automationScheduler.ts` records
  scheduled occurrences, reconciles each project independently, and dispatches
  bounded concurrent runs. It refreshes a shared Redis readiness heartbeat
  independently of sweeps. The integrity runner also reconciles expired leases
  and reservations when the scheduler is disabled; it never executes agent work.
- `src/features/in-app-agent-retention-cleaner/` expires conversations under
  current licensed project retention policies. Its exclusive periodic runner
  starts independently of batch-retention and assistant enablement, processes
  bounded batches, revokes MCP keys before cascading deletion, and leaves
  unfinished runs to the integrity runner.
- Background MCP tasks: when a Langfuse MCP tool starts a task, the run gets
  its handle at once (`src/features/in-app-agent/runtime/backgroundTasks.ts`)
  as the tool result, which is the conversation's record of the task. There is
  no task table. `src/features/in-app-agent/backgroundTasks.ts` polls through
  `in-app-agent-task-poll-queue`: each delayed job re-checks the user's
  project access, reads the task once with `tasks/get` under a short-lived
  key, and enqueues the next poll. An ended task waits until the conversation
  is idle, then starts a run carrying its task notification, at most once per
  task.
- `src/features/in-app-agent/runtime/` owns Mastra adaptation, agent execution,
  instrumentation, prompt loading, continuation handling, tools, skills, and
  sandbox providers.
- `src/features/in-app-agent/runtime/skills/` exposes the repository Halo skills (`LANGFUSE_HALO_SKILLS` from `@repo/langfuse-skills`, including `langfuse` and `reports`) and tagged hosted production skills through Mastra's read-only `SkillSource` interface (`skill-source.ts`), and filters tool-gated skills via `resolveRuntimeSkillSource` (`index.ts`) using `isInAppAgentSkillAvailable` from `@langfuse/shared/in-app-agent`. Hosted manifests take precedence by name; missing, unselected, or failed hosted lookups fall back to repository skills. Without a tag, only repository skills are exposed. A failed hosted catalogue request retains the repository catalogue. Caller cancellation propagates. Selected manifests and file contents are cached for each run; failed content requests can be retried. The next run discovers hosted updates. The agent's skills-only `Workspace` owns discovery, catalogue injection, search, and skill tools. The tracing processor records that same discovered catalogue.
- Worker env owns queue concurrency and sandbox configuration. Shared env owns
  the local AI profile (`LANGFUSE_AI_FEATURES_AWS_PROFILE`, with the legacy
  `LANGFUSE_IN_APP_AGENT_AWS_PROFILE` fallback); `AWS_PROFILE` takes precedence.
  Enablement is `LANGFUSE_IN_APP_AGENT_ENABLED` via
  `isInAppAgentInstanceEnabled()`. Optional
  `QUEUE_CONSUMER_IN_APP_AGENT_RUN_QUEUE_IS_ENABLED=false` and
  `LANGFUSE_IN_APP_AGENT_INTEGRITY_RUNNER_ENABLED=false` opt a split-role
  worker out of the queue consumer (and nested DLQ retry) or integrity runner.
  `QUEUE_CONSUMER_IN_APP_AGENT_TASK_POLL_QUEUE_IS_ENABLED=false` stops a
  worker polling background tasks, and its Halo turns then wait for task
  results inline.
  `LANGFUSE_IN_APP_AGENT_DOCS_MCP_URL` sets the docs MCP server (default
  `https://langfuse.com/api/mcp`). Only its read-only tools,
  listed in shared `mcpPolicy.ts`, are auto-approved.
  Shared lifecycle policy values are fixed constants, so web and worker cannot
  diverge.
- Persisted/queued contracts, lifecycle, storage, MCP policy, tool-result
  handling, and the seeded system prompt remain explicit shared subpaths.

## Package-Specific Rules

- Keep tests independent; no ordering assumptions.
- Before enabling `isolate: false`, make every file restore its timers, environment/global stubs, spies, listeners, mutable module state, and pending work in `afterAll`. Delete only its own database rows and Redis keys; close private clients while keeping reused singletons open. Module mocks need an explicit reset contract or file isolation.
- Verify reused workers with at least two recorded shuffle seeds and one worker (`--sequence.shuffle.files --sequence.seed=<seed> --maxWorkers=1`). Order-dependent failures must stay red; fix the leak without retries or wider timeouts.
- Avoid editing `dist/*` directly.
- Coordinate shared changes with `../packages/shared`.
- Changes to `src/features/blobstorage/` (export pipeline, enrichment logic,
  field additions, latency unit handling) should be reviewed against the
  published blob storage docs for consistency — fetch the latest pages and
  surface any discrepancies:
  - https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage
  - https://langfuse.com/docs/api-and-data-platform/features/blob-storage-export-fields
- be very mindful of adding additional `JSON.parse` calls in the ingestion processing pipeline. Those can cause performance issues, because JSONs might be very large. Ideally, parse each JSON subset only once.
