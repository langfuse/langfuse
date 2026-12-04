# OTEL replay tests

Run the OTEL replay suites against an isolated ClickHouse table:

```sh
pnpm --filter worker run build
pnpm --filter worker run test:otel-replay
```

Use local or disposable test services: migrated ClickHouse and Postgres databases
and Redis without active ingestion consumers. The
test client uses `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, and
`CLICKHOUSE_DB`; Vitest loads the repository's `.env` without overriding supplied
environment variables. The configured user needs to read the `events_full`
schema and create, insert into, select from, and drop the test tables. An
unavailable ClickHouse server fails the run.

## What a replay checks

1. Run the same stored JSON through original TypeScript, TypeScript with early
   media extraction, and Rust with early media extraction. The Rust
   path also normalizes and enriches spans and detects remaining media.
2. Let each production writer encode and send its insert. The test client
   redirects, for example, an `events_full` insert to a fresh table with the
   same columns and defaults. An insert into an unexpected table fails the test.
3. Flush the writers and compare the rows ClickHouse stored. In dual-write
   tests, the harness also processes its own legacy jobs and checks the trace
   and observation tables. It removes those jobs even if processing fails.
4. One generated suite also compares what the TypeScript and Rust paths hand evaluation scheduling for each span. It builds spans from every attribute key the TypeScript processor names and lists the keys the two paths still read differently.

The test tables use the Memory engine. They exercise serialization, column types,
and defaults. MergeTree deduplication and materialized views need separate coverage.
Generated cases have reproducible seeds. The harness disables retries, blob-storage
file logging, and background trace evaluation jobs.

## Scope and caveats

- Scratch tables isolate ClickHouse inserts and provide predictable readback
  targets. They do not isolate the whole application from production services.
  Dual tests create Postgres project/session state and real Redis jobs; run them
  only against test services. Another worker consuming those jobs would race the
  harness.
- Each replay processes one document under the direct-v4 route, with optional
  legacy writes. The job explicitly selects ingestion version 4; an empty
  staging table does not test the queue-forwarded events route.
- Legacy merge reads still target ordinary trace and observation tables. Dual
  cases use fresh projects with no existing rows. They do not cover updates
  across replay calls: a later call cannot read the earlier scratch writes.
  Such tests need reads and writes to share the same isolated state first.
- The harness invokes production queue processors in-process, including the
  legacy jobs it enqueues. It does not exercise BullMQ worker consumption,
  Redis deserialization, scheduling, or retries.
- Media uploads and association writes use test doubles. Their calls can verify
  content and destinations, but do not prove object-storage persistence or
  Postgres media/link persistence. Model/prompt lookups and evaluation services
  are also controlled rather than end-to-end.

The current corpus is synthetic. Production S3 capture is a separate extension:
preserve the raw object bytes, then replay against local services with an
explicit routing/configuration context. Running from a bastion is compatible
with that model, but pointing this test command at production databases or
queues is not.

## Persisted event size

`events_full.event_bytes` uses ClickHouse's `byteSize(...)` estimate of input, output, metadata, trace/span/user/session identifiers, names and status text after media extraction and overflow. Internal bookkeeping, derived values and copied experiment metadata are excluded. This measures typed, uncompressed customer payload rather than JSON length or disk usage. Core and billing projections retain the untruncated payload estimate. Keep the formula stable across small schema additions; include new large customer payload fields through a later migration.

At startup, TypeScript writers detect the sizing DEFAULT with `DESCRIBE TABLE events_full`. If confirmed, direct and staging writes omit `event_bytes`; otherwise they keep their legacy estimates. Detection failures warn and continue. The mode stays fixed until restart. Native blocks always omit the column and require the migration first. Older writers may still supply explicit sizes. Historical rows and backfill accounting are unchanged. Restore older writers before rolling back the database default.

Raw ingress limits and byte-length telemetry remain pre-media measurements. Trace dispatch intake estimates read capacity separately for sampled spans. See [trace-window size estimates](../traceDispatch/README.md#trace-window-size-estimates).

## Rust direct processing

`LANGFUSE_OTEL_DIRECT_IMPLEMENTATION=rust` selects Rust for direct events-table writes in projects admitted by the early-media selector. `LANGFUSE_OTEL_DIRECT_IMPLEMENTATION_RUST_PROJECT_IDS` does the same for the listed projects only, while every other project stays on TypeScript; a listed project must also be admitted by the early-media selector, or the worker refuses to start. `langfuse.ingestion.otel.direct_implementation` counts direct writes by `implementation`, and the job span carries the same value. Both require early extraction; media uploads remain optional. Unselected projects keep the original TypeScript path. Legacy writes remain in TypeScript in dual-write mode; events-only Rust jobs skip constructing the TypeScript span graph. The Rust path retains the native media registry through normalization and service calls.

Native errors reject the job without falling back to TypeScript processing.

## Event lookup failures

Both direct paths resolve every event's prompt, model, pricing and skill lookups before any event is written or scheduled for evaluation. `eventRecordFailure.ts` decides what a failed lookup means:

- Postgres, Redis or the network being unavailable or timing out rejects the job, so the queue retries the batch.
- Any other failure, such as a value Postgres rejects or a timestamp that cannot be converted, comes from the event and would repeat on every attempt. It drops only that event, which is logged and counted in `langfuse.ingestion.otel.dropped_event` by `implementation` and `error_type`.

An error the classifier does not recognize counts as the event's. On the Rust path, events that make the same lookup request share one result, so a failed request drops all of them and is counted once.

## Rust shadow run

For projects whose direct writer is TypeScript, `LANGFUSE_OTEL_NATIVE_SHADOW_SAMPLE_RATE` (0 to 1, default 0) selects a share of batches that the Rust path processes as well, and the worker compares the two. The Rust run writes rows to `events_native_test` only. It uploads no media and makes no evaluation or trace-activity write.

**Setup.** Only projects that use early media extraction are sampled. Run `otel-shadow-table.sql`, one of the shared package's ClickHouse scripts, in the ingestion writer's database before raising the rate; `pnpm --filter=shared run ch:dev-tables` does it locally. It is not a migration, so drop and recreate the table after a migration changes the `events_full` columns. Rows expire early on the next UTC day.

**Reading a comparison.** Metrics use the prefix `langfuse.ingestion.otel.shadow.`; the Rust run's own metrics are named `langfuse.shadow.*`.

`batch` by `result`:

- `both_ok`, `rust_failed`, `ts_failed`, `both_failed`: which path failed, with the failure class in `ts_error` and `rust_error`. `row_keys` says whether both wrote the same rows in this attempt; rows left by an earlier attempt of the same file can make the stored rows match when the attempts did not. It is `unchecked` when TypeScript could not build or write a span's row. `eval_writes` and `eval_snapshots` say whether both made the same evaluation writes, and are `unchecked` when one of TypeScript's evaluation writes failed.
- `throttled`: selected by the rate but not sampled, because too many rows waited to be compared on that worker. An `OTEL shadow sampling is throttled` warning gives the effective rate.
- `skipped`: sampled, but the worker was at its limit of Rust runs in flight.

`rows` by `outcome`:

- `matched`: every compared column matched or a verifier rule explained its difference.
- `different`: both paths stored the row and at least one difference is unexplained; `rows.changed_column` names it.
- `missing_rust`, `missing_ts`: the named path has no row under that file, trace id, span id and start time. A span the two paths store under different start times counts as both.
- `not_found`: neither table had the row when it was read.
- `read_error`, `unverified`: the read failed, or the row's start time was not readable.

The Rust verifier runs its rules on the libuv pool for changed inputs, outputs and metadata values. It pairs metadata entries by position when the names match in order. Every changed entry must pass a rule for the column to count as explained.

The `inline_media` rule covers a data URI that TypeScript stored inline and Rust replaced with a media reference. TypeScript scans a stored string as written, while Rust also decodes JSON held in strings, such as tool-call arguments, so Rust finds URIs that only end at an escaped quote or line break. The rule applies to any shape. At every point where the two values diverge, TypeScript must hold a complete data URI and Rust the reference that the ingestion decoder derives from its bytes; every other byte must be equal. A URI both paths keep inline is part of that equal text. The URI must start outside a longer word and end at a double quote, a line break or the end of the value. After a line break, the URI stays flagged when the next line could continue the attachment: it starts with a base64 character or an escape after an unpadded URI, or with 20 base64 characters after a padded one.

The `media_json_formatting` rule covers JSON objects and arrays containing a media reference. TypeScript can reserialize a document during media extraction while Rust preserves its original spacing and Unicode escapes. The verifier compares decoded strings and requires the same field order, array order, and spelling of numbers and other literals. Whitespace inside a string remains significant.

The worker logs one summary per compared file with the file key and the number of values each rule explains. Other changed columns still count toward `different`.

For `duration_ms`, compare only batches tagged `side_effects:none` and `write_mode:events_only`.

For the Rust breakdown, group `langfuse.shadow.ingestion.otel.stage_duration_ms` by `stage` and `scope`. For `process` and `complete`, `worker` measures the awaited call and `native` measures elapsed time executing its libuv task. The difference includes queueing, argument and result conversion, and resuming JavaScript. The worker-only `lookups` stage measures model, prompt and skill resolution. It runs within `services`, which waits for those lookups, evaluation rules and media work in parallel.

**Limits.**

- A failed TypeScript media upload can show as a `different` row because the Rust run simulates upload success. The rules above compare stored representations only.
- Follow-up reads for `input`, `output` and `metadata_values` are batched by column. Up to 64 changed column values share a 32 MiB budget across their TypeScript and Rust copies. Each changed metadata entry uses one of the 64 available rule checks. Differences outside those limits, or whose original values can no longer be read, are reported.
- Rows that reach ClickHouse after the comparison read count as missing, or as `not_found` when both sides are late.
- A span sent twice, such as an exporter retry, is stored in two files but keeps one row in `events_full`. When the kept row belongs to the other file, the sampled file's span counts as `missing_ts`.
- A batch whose TypeScript processing fails before the direct step is not compared.
- The Rust addon records five counters under their production names, so they read high by the sample rate: `langfuse.ingestion.otel.conversion_failure`, `langfuse.ingestion.metadata_dropped`, `langfuse.ingestion.metadata_undecoded`, `langfuse.ingestion.usage_details.validation_failure` and `langfuse.ingestion.usage_details.total_mismatch`.
- A model, prompt or rule lookup that fails during the Rust run only, or a rule lookup that fails for TypeScript only, can show as `different` in `row_keys` or `eval_writes`.
