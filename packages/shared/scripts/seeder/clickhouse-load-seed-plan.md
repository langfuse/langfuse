# ClickHouse Load-Seed Plan — `traces`, `observations` & `events_full`

Working notes for generating realistic, *cheaply parameterizable* seed data
for a load test against ClickHouse. The goal is one `INSERT INTO ... SELECT
FROM numbers(N)` statement per table that can be invoked repeatedly in
batches to drive sustained write load against multiple `project_id`s.

## Goals & constraints

- One INSERT per table (`traces`, `observations`, `events_full`); no per-row
  Node code path.
- Configurable knobs (passed in via CTE constants — see §3):
  - **Volume**: total rows per batch, batches per second, day-spread.
  - **Cardinality buckets**: `version`, `release`, `environment`, `name`,
    `level` — pick-from-set of 3–5.
  - **High-cardinality strings**: `user_id`, `session_id`, `trace_id`,
    `id` — pool size param so we can dial repetition.
  - **Project distribution**: static array of `project_id`s; rows are
    bucketed into them so multiple projects appear in one INSERT.
  - **Length distribution** for `input` / `output` / `metadata`: control
    via `p95_bytes` and `max_bytes` (50 MiB cap). Body is built by
    repeating an ASCII fragment and slicing to the chosen length.
  - **Heavy-metadata fraction**: e.g. 5 % of rows get one or two map
    entries with very large values.
- Trace↔observation correlation: deterministic IDs so observations
  reference real traces without a join.
- No prerequisite postgres state — load test runs purely against CH.
- Keep it idempotent enough that re-running with the same `BATCH_NO`
  doesn't blow up (use `id` derived from `(BATCH_NO, number)` so re-runs
  collide and ReplacingMergeTree dedupes on `id`).

## Final SQL — `traces`

```sql
INSERT INTO traces
WITH
  toUInt64({{ROW_COUNT}})     AS row_count,
  toUInt32({{DAY_WINDOW}})    AS day_window,
  toUInt64({{BATCH_NO}})      AS batch_no,
  ['v1.0','v1.1','v2.0','v2.1','v3.0']    AS versions,
  ['stable','canary','rc','nightly']      AS releases,
  ['default','staging','prod','eu-prod']  AS envs,
  ['proj-load-a','proj-load-b','proj-load-c','proj-load-d'] AS projects,
  toUInt64(50000)             AS user_pool_size,
  toUInt64(10000)             AS session_pool_size,
  toUInt64(2000)              AS name_pool_size,
  toUInt64(2048)              AS p95_bytes,
  toUInt64(50 * 1024 * 1024)  AS max_bytes,
  toUInt8(5)                  AS large_pct,
  toUInt8(5)                  AS heavy_meta_pct,
  toUInt64(1024 * 1024)       AS heavy_meta_bytes
SELECT
  concat('trace-', toString(batch_no), '-', toString(number))           AS id,
  toDateTime64(now() - randUniform(0, day_window * 86400), 3)           AS timestamp,
  concat('trace-name-', toString(rand() % name_pool_size))              AS name,
  if(rand() % 100 < 70,
     concat('user-', toString(cityHash64(rand64()) % user_pool_size)),
     NULL)                                                              AS user_id,
  multiIf(
    (rand() % 100) < heavy_meta_pct,
    map('big_payload', randomPrintableASCII(heavy_meta_bytes),
        'kind',        'oversized'),
    map('env',    envs[1 + (rand() % length(envs))],
        'tenant', concat('t-', toString(rand() % 200)),
        'region', arrayElement(['us-east','eu-west','ap-south'], 1 + (rand() % 3)))
  )                                                                     AS metadata,
  releases[1 + (rand() % length(releases))]                             AS release,
  versions[1 + (rand() % length(versions))]                             AS version,
  projects[1 + (number % length(projects))]                             AS project_id,
  envs[1 + (rand() % length(envs))]                                     AS environment,
  rand() % 10 < 8                                                       AS public,
  rand() % 10 < 1                                                       AS bookmarked,
  if(rand() % 10 < 3, ['production','ai-agent'], [])                    AS tags,
  randomPrintableASCII(
    multiIf((rand() % 100) < (100 - large_pct),
            toUInt64(64) + (rand64() % (p95_bytes - 64)),
            p95_bytes + (rand64() % (max_bytes - p95_bytes)))
  )                                                                     AS input,
  randomPrintableASCII(
    multiIf((rand() % 100) < (100 - large_pct),
            toUInt64(64) + (rand64() % (p95_bytes - 64)),
            p95_bytes + (rand64() % (max_bytes - p95_bytes)))
  )                                                                     AS output,
  if(rand() % 100 < 60,
     concat('sess-', toString(cityHash64(rand64()) % session_pool_size)),
     NULL)                                                              AS session_id,
  now()                                                                 AS created_at,
  now()                                                                 AS updated_at,
  now()                                                                 AS event_ts,
  toUInt8(0)                                                            AS is_deleted
FROM numbers({{ROW_COUNT}})  -- table function args must be literals, not WITH aliases
SETTINGS
  max_block_size              = 256;
```

## Final SQL — `observations`

```sql
INSERT INTO observations
WITH
  toUInt64({{ROW_COUNT}})                  AS row_count,           -- e.g. 5x trace rows
  toUInt32({{DAY_WINDOW}})                 AS day_window,
  toUInt64({{BATCH_NO}})                   AS batch_no,
  toUInt64({{TRACES_IN_BATCH}})            AS traces_in_batch,
  toUInt8({{OBS_PER_TRACE}})               AS obs_per_trace,       -- typical fanout
  ['default','staging','prod','eu-prod']                AS envs,
  ['DEFAULT','DEBUG','WARNING','ERROR']                 AS levels,
  ['GENERATION','SPAN','EVENT','AGENT','TOOL']          AS obs_types,
  ['gpt-4o','gpt-4o-mini','claude-sonnet-4','claude-haiku-4','gemini-2.0'] AS models,
  ['v1.0','v1.1','v2.0']                                AS versions,
  ['proj-load-a','proj-load-b','proj-load-c','proj-load-d'] AS projects,
  toUInt64(2048)                AS p95_bytes,
  toUInt64(50 * 1024 * 1024)    AS max_bytes,
  toUInt8(5)                    AS large_pct,
  toUInt8(5)                    AS heavy_meta_pct,
  toUInt64(1024 * 1024)         AS heavy_meta_bytes,
  toUInt64(2000)                AS name_pool_size
SELECT
  concat('obs-', toString(batch_no), '-', toString(number))             AS id,
  -- trace_id derived from the same (batch_no, number/obs_per_trace) scheme
  concat('trace-', toString(batch_no),
         '-', toString(intDiv(number, obs_per_trace) % traces_in_batch)) AS trace_id,
  -- project_id must match the parent trace
  projects[1 + ((intDiv(number, obs_per_trace) % traces_in_batch) % length(projects))] AS project_id,
  envs[1 + (rand() % length(envs))]                                     AS environment,
  obs_types[1 + (rand() % length(obs_types))]                           AS type,
  if(number % obs_per_trace = 0, NULL,
     concat('obs-', toString(batch_no), '-', toString(number - 1)))     AS parent_observation_id,
  toDateTime64(now() - randUniform(0, day_window * 86400), 3)           AS start_time,
  addMilliseconds(start_time, toInt64(randUniform(50, 5000)))           AS end_time,
  concat('obs-name-', toString(rand() % name_pool_size))                AS name,
  multiIf(
    (rand() % 100) < heavy_meta_pct,
    map('big_payload', randomPrintableASCII(heavy_meta_bytes),
        'kind',        'oversized'),
    map('step', toString(number % obs_per_trace),
        'env',  envs[1 + (rand() % length(envs))])
  )                                                                     AS metadata,
  levels[1 + (rand() % length(levels))]                                 AS level,
  if(rand() % 100 < 5, 'failed downstream call', NULL)                  AS status_message,
  versions[1 + (rand() % length(versions))]                             AS version,
  -- input/output: gate on type, same length distribution as traces
  if(type IN ('GENERATION','EMBEDDING','TOOL'),
     randomPrintableASCII(
       multiIf((rand() % 100) < (100 - large_pct),
               toUInt64(64) + (rand64() % (p95_bytes - 64)),
               p95_bytes + (rand64() % (max_bytes - p95_bytes)))),
     NULL)                                                              AS input,
  if(type IN ('GENERATION','EMBEDDING','TOOL','RETRIEVER','EVALUATOR'),
     randomPrintableASCII(
       multiIf((rand() % 100) < (100 - large_pct),
               toUInt64(64) + (rand64() % (p95_bytes - 64)),
               p95_bytes + (rand64() % (max_bytes - p95_bytes)))),
     NULL)                                                              AS output,
  if(type = 'GENERATION', models[1 + (rand() % length(models))], NULL)  AS provided_model_name,
  if(type = 'GENERATION', concat('model-', toString(rand() % 50)), NULL) AS internal_model_id,
  if(type = 'GENERATION', '{"temperature":0.7,"max_tokens":2000}', NULL) AS model_parameters,
  if(type = 'GENERATION',
     map('input',  toUInt64(randUniform(20, 4000)),
         'output', toUInt64(randUniform(10, 2000)),
         'total',  toUInt64(randUniform(30, 6000))),
     map())                                                             AS provided_usage_details,
  if(type = 'GENERATION',
     map('input',  toUInt64(randUniform(20, 4000)),
         'output', toUInt64(randUniform(10, 2000)),
         'total',  toUInt64(randUniform(30, 6000))),
     map())                                                             AS usage_details,
  if(type = 'GENERATION',
     map('input',  toDecimal64(randUniform(0.00001, 0.005), 12),
         'output', toDecimal64(randUniform(0.00001, 0.01),  12),
         'total',  toDecimal64(randUniform(0.00002, 0.015), 12)),
     map())                                                             AS provided_cost_details,
  if(type = 'GENERATION',
     map('input',  toDecimal64(randUniform(0.00001, 0.005), 12),
         'output', toDecimal64(randUniform(0.00001, 0.01),  12),
         'total',  toDecimal64(randUniform(0.00002, 0.015), 12)),
     map())                                                             AS cost_details,
  if(type = 'GENERATION', toDecimal64(randUniform(0.00002, 0.015), 12), NULL) AS total_cost,
  if(type = 'GENERATION', addMilliseconds(start_time, toInt64(randUniform(50, 500))), NULL) AS completion_start_time,
  NULL                                                                  AS prompt_id,
  NULL                                                                  AS prompt_name,
  NULL                                                                  AS prompt_version,
  start_time                                                            AS created_at,
  start_time                                                            AS updated_at,
  start_time                                                            AS event_ts,
  toUInt8(0)                                                            AS is_deleted,
  ''                                                                    AS usage_pricing_tier_id,
  ''                                                                    AS usage_pricing_tier_name,
  map()                                                                 AS tool_definitions,
  []                                                                    AS tool_calls,
  []                                                                    AS tool_call_names
FROM numbers({{ROW_COUNT}})  -- table function args must be literals, not WITH aliases
SETTINGS
  max_block_size              = 256;
```

## Final SQL — `events_full` (v4)

One statement writes whole traces in the native OTel shape (`source =
'otel'`): row `number` belongs to trace `intDiv(number, SPANS_PER_TRACE)`;
position 0 is the root span (`parent_span_id = ''`, type `AGENT`, carries the
trace input/output) and the remaining spans form a binary tree under it.
`events_core` fills through `events_core_mv`, and the billing MVs write the
usage ledger (see below).

- **Placeholders**: `TRACES_IN_BATCH`, `SPANS_PER_TRACE`, `DAY_WINDOW`
  (≥ 1, it is a modulus), `BATCH_NO`, and `ROW_COUNT` =
  `TRACES_IN_BATCH × SPANS_PER_TRACE` written out as a number. Table
  function arguments such as `numbers()` must be literals: the old analyzer
  (`enable_analyzer = 0`) rejects `WITH` aliases there with `Missing
  columns`. Keep `SPANS_PER_TRACE` a power of two ≤ 256 so no trace is split
  across insert blocks.
- **Trace-level consistency**: name, user, session, environment, tags,
  release, version and project come from a per-trace hash, so every span of a
  trace agrees, as ingestion propagates them.
- **IDs**: 32-hex `trace_id`, 16-hex `span_id`, both derived from
  `(BATCH_NO, number)`. Start times hang off `toStartOfHour(now())`, so a
  re-run of the same `BATCH_NO` within the hour lands on the same ORDER BY
  key and `ReplacingMergeTree` collapses it.
- **Explicit column list**: `INSERT … SELECT` maps by position, and later
  migrations appended columns (`ingestion_*`, `evaluator_*`, `skills_*`). The
  list also lets `event_bytes` fall back to its `byteSize(...)` default
  (migration 0056), the value billing reads.
- **Payload knobs**: identical to `traces` (`p95_bytes`, `max_bytes`,
  `large_pct`, `heavy_meta_pct`, `heavy_meta_bytes`). Only the root and
  `GENERATION` / `TOOL` / `RETRIEVER` spans get input/output; payload lengths
  of 0 keep the other spans free of generated strings.

Producing billable usage:

- Use a fresh `BATCH_NO` per run. The ledger bills an id once per window and
  skips ids it saw in the previous 24 h, so re-running a batch adds load but
  no new usage.
- Replace `projects` with real project ids. The ledger is keyed by
  `project_id`; usage only attaches to an organization when the project
  exists in Postgres.
- `start_time` may lie up to `DAY_WINDOW` days back; billing keys on
  `created_at` (set to now), which the MVs require within 48 h.

```sql
INSERT INTO events_full (
  project_id, trace_id, span_id, parent_span_id,
  start_time, end_time, completion_start_time,
  name, type, environment, version, release,
  trace_name, user_id, session_id, tags,
  level, status_message, bookmarked, public,
  provided_model_name, model_id, model_parameters,
  provided_usage_details, usage_details,
  provided_cost_details, cost_details,
  input, output, metadata_names, metadata_values,
  source, service_name, scope_name,
  telemetry_sdk_language, telemetry_sdk_name, telemetry_sdk_version,
  created_at, updated_at, event_ts, is_deleted
)
WITH
  toUInt64({{TRACES_IN_BATCH}})  AS traces_in_batch,
  toUInt64({{SPANS_PER_TRACE}})  AS spans_per_trace,     -- power of two ≤ 256 keeps a trace in one insert block
  toUInt32({{DAY_WINDOW}})       AS day_window,
  toUInt64({{BATCH_NO}})         AS batch_no,
  ['v1.0','v1.1','v2.0','v2.1','v3.0']    AS versions,
  ['stable','canary','rc','nightly']      AS releases,
  ['default','staging','prod','eu-prod']  AS envs,
  ['DEFAULT','DEFAULT','DEFAULT','DEFAULT','DEBUG','WARNING','ERROR'] AS levels,
  ['GENERATION','GENERATION','GENERATION','SPAN','SPAN','TOOL','TOOL','EVENT','RETRIEVER'] AS child_types,
  ['gpt-4o','gpt-4o-mini','claude-sonnet-4','claude-haiku-4','gemini-2.0'] AS models,
  ['proj-load-a','proj-load-b','proj-load-c','proj-load-d'] AS projects,
  toUInt64(50000)             AS user_pool_size,
  toUInt64(10000)             AS session_pool_size,
  toUInt64(2000)              AS name_pool_size,
  toUInt64(2048)              AS p95_bytes,
  toUInt64(50 * 1024 * 1024)  AS max_bytes,
  toUInt8(5)                  AS large_pct,
  toUInt8(5)                  AS heavy_meta_pct,
  toUInt64(1024 * 1024)       AS heavy_meta_bytes,
  -- Per-row helpers. `th` seeds every trace-level attribute, so all spans of
  -- a trace agree on name, user, session, env, tags, release and version.
  intDiv(number, spans_per_trace)                                  AS trace_idx,
  number % spans_per_trace                                         AS pos,
  cityHash64(batch_no, trace_idx)                                  AS th,
  number - pos + intDiv(greatest(pos, 1) - 1, 2)                   AS parent_row,  -- binary tree under the root
  if(pos = 0, 'AGENT',
     child_types[1 + cityHash64(batch_no, number, 2) % length(child_types)]) AS obs_type,
  obs_type = 'GENERATION'                                          AS is_gen,
  pos = 0 OR obs_type IN ('GENERATION','TOOL','RETRIEVER')         AS has_io,
  cityHash64(batch_no, number, 10) % 100 < heavy_meta_pct          AS is_heavy,
  20 + cityHash64(batch_no, number, 3) % 4000                      AS in_tok,
  10 + cityHash64(batch_no, number, 4) % 2000                      AS out_tok,
  if(cityHash64(batch_no, number, 6) % 100 < large_pct,
     p95_bytes + cityHash64(batch_no, number, 7) % (max_bytes - p95_bytes),
     64 + cityHash64(batch_no, number, 7) % (p95_bytes - 64))      AS in_len,
  if(cityHash64(batch_no, number, 8) % 100 < large_pct,
     p95_bytes + cityHash64(batch_no, number, 9) % (max_bytes - p95_bytes),
     64 + cityHash64(batch_no, number, 9) % (p95_bytes - 64))      AS out_len,
  -- Start times are derived from the batch, not the wall clock, so a re-run of
  -- the same BATCH_NO within the same hour lands on the same ORDER BY key.
  addMilliseconds(toDateTime64(toStartOfHour(now()), 6),
                  -toInt64(th % (toUInt64(day_window) * 86400000))) AS trace_start
SELECT
  projects[1 + (trace_idx % length(projects))]                     AS project_id,
  lower(hex(MD5(concat('lf-load-', toString(batch_no), '-', toString(trace_idx))))) AS trace_id,
  leftPad(lower(hex(cityHash64(batch_no, number))), 16, '0')       AS span_id,
  if(pos = 0, '',
     leftPad(lower(hex(cityHash64(batch_no, parent_row))), 16, '0')) AS parent_span_id,
  addMilliseconds(trace_start,
                  toInt64(pos * 250 + cityHash64(batch_no, number, 1) % 200)) AS start_time,
  addMilliseconds(start_time, toInt64(multiIf(
    pos = 0, spans_per_trace * 250 + 8000,
    is_gen,  300 + cityHash64(batch_no, number, 11) % 7700,
             5 + cityHash64(batch_no, number, 11) % 1500)))        AS end_time,
  if(is_gen, addMilliseconds(start_time,
                             toInt64(50 + cityHash64(batch_no, number, 12) % 450)),
     NULL)                                                         AS completion_start_time,
  if(pos = 0, trace_name,
     concat('obs-name-', toString(cityHash64(batch_no, number, 13) % name_pool_size))) AS name,
  obs_type                                                         AS type,
  envs[1 + cityHash64(th, 1) % length(envs)]                       AS environment,
  versions[1 + cityHash64(th, 2) % length(versions)]               AS version,
  releases[1 + cityHash64(th, 3) % length(releases)]               AS release,
  concat('trace-name-', toString(cityHash64(th, 4) % name_pool_size)) AS trace_name,
  if(cityHash64(th, 5) % 100 < 70,
     concat('user-', toString(cityHash64(th, 6) % user_pool_size)), '') AS user_id,
  if(cityHash64(th, 7) % 100 < 60,
     concat('sess-', toString(cityHash64(th, 8) % session_pool_size)), '') AS session_id,
  if(cityHash64(th, 9) % 10 < 3, ['production','ai-agent'], [])     AS tags,
  if(pos = 0, 'DEFAULT',
     levels[1 + cityHash64(batch_no, number, 14) % length(levels)]) AS level,
  if(level = 'ERROR', 'failed downstream call', '')                AS status_message,
  pos = 0 AND cityHash64(th, 10) % 10 < 1                          AS bookmarked,
  cityHash64(th, 11) % 10 < 8                                      AS public,
  if(is_gen, models[1 + cityHash64(batch_no, number, 5) % length(models)], '') AS provided_model_name,
  if(is_gen, concat('model-', toString(cityHash64(batch_no, number, 5) % 50)), '') AS model_id,
  if(is_gen, '{"temperature":0.7,"max_tokens":2000}', '{}')        AS model_parameters,
  if(is_gen, map('input', in_tok, 'output', out_tok, 'total', in_tok + out_tok),
     CAST(map(), 'Map(String, UInt64)'))                           AS provided_usage_details,
  provided_usage_details                                           AS usage_details,
  if(is_gen, map('input',  toDecimal64(in_tok  * 0.0000025, 12),
                 'output', toDecimal64(out_tok * 0.00001,   12),
                 'total',  toDecimal64(in_tok  * 0.0000025 + out_tok * 0.00001, 12)),
     CAST(map(), 'Map(String, Decimal(18, 12))'))                  AS provided_cost_details,
  provided_cost_details                                            AS cost_details,
  -- Length 0 when unused, so non-I/O spans and light rows generate no payload.
  randomPrintableASCII(if(has_io, in_len, 0))                      AS input,
  randomPrintableASCII(if(has_io, out_len, 0))                     AS output,
  arrayConcat(['region','step','tenant'],
              if(is_heavy, ['big_payload'], []))                   AS metadata_names,
  arrayConcat([['us-east','eu-west','ap-south'][1 + cityHash64(th, 12) % 3],
               toString(pos),
               concat('t-', toString(cityHash64(th, 13) % 200))],
              if(is_heavy, [randomPrintableASCII(if(is_heavy, heavy_meta_bytes, 0))], [])) AS metadata_values,
  'otel'                                                           AS source,
  concat('load-svc-', toString(th % 5))                            AS service_name,
  'langfuse-sdk'                                                   AS scope_name,
  'python'                                                         AS telemetry_sdk_language,
  'opentelemetry'                                                  AS telemetry_sdk_name,
  '1.38.0'                                                         AS telemetry_sdk_version,
  now64(6)                                                         AS created_at,
  now64(6)                                                         AS updated_at,
  now64(6)                                                         AS event_ts,
  toUInt8(0)                                                       AS is_deleted
FROM numbers({{ROW_COUNT}})  -- = TRACES_IN_BATCH × SPANS_PER_TRACE; table function args must be literals
SETTINGS
  max_block_size = 256;
```

### Exact billable-unit run for one project

Every ledger row is a unit (`traces + observations + scores`, as the CHB
metrics API and Stripe count them). With 4 spans per trace each trace is
5 units, so 40,000 traces give exactly 160,000 observations + 40,000 traces =
200,000 units. Set `{{PROJECT_ID}}` to an existing project and `{{BATCH_NO}}`
to a value not used in the last 24 h. For another total, change
`traces_in_batch` and the literal in `numbers()` together. Payload caps are
lowered (64 KiB I/O, 16 KiB heavy metadata, ≈ 0.8 GiB uncompressed), since
the run is about units rather than payload volume.

- If the insert fails partway, re-run it with the **same** `BATCH_NO`: ids
  are time-independent, so the ledger dedupes them and the total stays
  200,000. A new `BATCH_NO` would add on top.
- For another 200,000 later, change only `BATCH_NO`.

```sql
INSERT INTO events_full (
  project_id, trace_id, span_id, parent_span_id,
  start_time, end_time, completion_start_time,
  name, type, environment, version, release,
  trace_name, user_id, session_id, tags,
  level, status_message, bookmarked, public,
  provided_model_name, model_id, model_parameters,
  provided_usage_details, usage_details,
  provided_cost_details, cost_details,
  input, output, metadata_names, metadata_values,
  source, service_name, scope_name,
  telemetry_sdk_language, telemetry_sdk_name, telemetry_sdk_version,
  created_at, updated_at, event_ts, is_deleted
)
WITH
  toUInt64(40000)     AS traces_in_batch,  -- × (4 spans + 1 trace) = 200,000 units
  toUInt64(4)         AS spans_per_trace,
  toUInt32(1)         AS day_window,
  toUInt64({{BATCH_NO}}) AS batch_no,      -- fresh per run, or the ledger skips the ids
  ['v1.0','v1.1','v2.0','v2.1','v3.0']    AS versions,
  ['stable','canary','rc','nightly']      AS releases,
  ['default','staging','prod','eu-prod']  AS envs,
  ['DEFAULT','DEFAULT','DEFAULT','DEFAULT','DEBUG','WARNING','ERROR'] AS levels,
  ['GENERATION','GENERATION','GENERATION','SPAN','SPAN','TOOL','TOOL','EVENT','RETRIEVER'] AS child_types,
  ['gpt-4o','gpt-4o-mini','claude-sonnet-4','claude-haiku-4','gemini-2.0'] AS models,
  ['{{PROJECT_ID}}']   AS projects,
  toUInt64(50000)             AS user_pool_size,
  toUInt64(10000)             AS session_pool_size,
  toUInt64(2000)              AS name_pool_size,
  toUInt64(2048)              AS p95_bytes,
  toUInt64(64 * 1024)         AS max_bytes,         -- staging: units, not payload volume
  toUInt8(5)                  AS large_pct,
  toUInt8(5)                  AS heavy_meta_pct,
  toUInt64(16 * 1024)         AS heavy_meta_bytes,
  -- Per-row helpers. `th` seeds every trace-level attribute, so all spans of
  -- a trace agree on name, user, session, env, tags, release and version.
  intDiv(number, spans_per_trace)                                  AS trace_idx,
  number % spans_per_trace                                         AS pos,
  cityHash64(batch_no, trace_idx)                                  AS th,
  number - pos + intDiv(greatest(pos, 1) - 1, 2)                   AS parent_row,  -- binary tree under the root
  if(pos = 0, 'AGENT',
     child_types[1 + cityHash64(batch_no, number, 2) % length(child_types)]) AS obs_type,
  obs_type = 'GENERATION'                                          AS is_gen,
  pos = 0 OR obs_type IN ('GENERATION','TOOL','RETRIEVER')         AS has_io,
  cityHash64(batch_no, number, 10) % 100 < heavy_meta_pct          AS is_heavy,
  20 + cityHash64(batch_no, number, 3) % 4000                      AS in_tok,
  10 + cityHash64(batch_no, number, 4) % 2000                      AS out_tok,
  if(cityHash64(batch_no, number, 6) % 100 < large_pct,
     p95_bytes + cityHash64(batch_no, number, 7) % (max_bytes - p95_bytes),
     64 + cityHash64(batch_no, number, 7) % (p95_bytes - 64))      AS in_len,
  if(cityHash64(batch_no, number, 8) % 100 < large_pct,
     p95_bytes + cityHash64(batch_no, number, 9) % (max_bytes - p95_bytes),
     64 + cityHash64(batch_no, number, 9) % (p95_bytes - 64))      AS out_len,
  -- Start times are derived from the batch, not the wall clock, so a re-run of
  -- the same BATCH_NO within the same hour lands on the same ORDER BY key.
  addMilliseconds(toDateTime64(toStartOfHour(now()), 6),
                  -toInt64(th % (toUInt64(day_window) * 86400000))) AS trace_start
SELECT
  projects[1 + (trace_idx % length(projects))]                     AS project_id,
  lower(hex(MD5(concat('lf-load-', toString(batch_no), '-', toString(trace_idx))))) AS trace_id,
  leftPad(lower(hex(cityHash64(batch_no, number))), 16, '0')       AS span_id,
  if(pos = 0, '',
     leftPad(lower(hex(cityHash64(batch_no, parent_row))), 16, '0')) AS parent_span_id,
  addMilliseconds(trace_start,
                  toInt64(pos * 250 + cityHash64(batch_no, number, 1) % 200)) AS start_time,
  addMilliseconds(start_time, toInt64(multiIf(
    pos = 0, spans_per_trace * 250 + 8000,
    is_gen,  300 + cityHash64(batch_no, number, 11) % 7700,
             5 + cityHash64(batch_no, number, 11) % 1500)))        AS end_time,
  if(is_gen, addMilliseconds(start_time,
                             toInt64(50 + cityHash64(batch_no, number, 12) % 450)),
     NULL)                                                         AS completion_start_time,
  if(pos = 0, trace_name,
     concat('obs-name-', toString(cityHash64(batch_no, number, 13) % name_pool_size))) AS name,
  obs_type                                                         AS type,
  envs[1 + cityHash64(th, 1) % length(envs)]                       AS environment,
  versions[1 + cityHash64(th, 2) % length(versions)]               AS version,
  releases[1 + cityHash64(th, 3) % length(releases)]               AS release,
  concat('trace-name-', toString(cityHash64(th, 4) % name_pool_size)) AS trace_name,
  if(cityHash64(th, 5) % 100 < 70,
     concat('user-', toString(cityHash64(th, 6) % user_pool_size)), '') AS user_id,
  if(cityHash64(th, 7) % 100 < 60,
     concat('sess-', toString(cityHash64(th, 8) % session_pool_size)), '') AS session_id,
  if(cityHash64(th, 9) % 10 < 3, ['production','ai-agent'], [])     AS tags,
  if(pos = 0, 'DEFAULT',
     levels[1 + cityHash64(batch_no, number, 14) % length(levels)]) AS level,
  if(level = 'ERROR', 'failed downstream call', '')                AS status_message,
  pos = 0 AND cityHash64(th, 10) % 10 < 1                          AS bookmarked,
  cityHash64(th, 11) % 10 < 8                                      AS public,
  if(is_gen, models[1 + cityHash64(batch_no, number, 5) % length(models)], '') AS provided_model_name,
  if(is_gen, concat('model-', toString(cityHash64(batch_no, number, 5) % 50)), '') AS model_id,
  if(is_gen, '{"temperature":0.7,"max_tokens":2000}', '{}')        AS model_parameters,
  if(is_gen, map('input', in_tok, 'output', out_tok, 'total', in_tok + out_tok),
     CAST(map(), 'Map(String, UInt64)'))                           AS provided_usage_details,
  provided_usage_details                                           AS usage_details,
  if(is_gen, map('input',  toDecimal64(in_tok  * 0.0000025, 12),
                 'output', toDecimal64(out_tok * 0.00001,   12),
                 'total',  toDecimal64(in_tok  * 0.0000025 + out_tok * 0.00001, 12)),
     CAST(map(), 'Map(String, Decimal(18, 12))'))                  AS provided_cost_details,
  provided_cost_details                                            AS cost_details,
  -- Length 0 when unused, so non-I/O spans and light rows generate no payload.
  randomPrintableASCII(if(has_io, in_len, 0))                      AS input,
  randomPrintableASCII(if(has_io, out_len, 0))                     AS output,
  arrayConcat(['region','step','tenant'],
              if(is_heavy, ['big_payload'], []))                   AS metadata_names,
  arrayConcat([['us-east','eu-west','ap-south'][1 + cityHash64(th, 12) % 3],
               toString(pos),
               concat('t-', toString(cityHash64(th, 13) % 200))],
              if(is_heavy, [randomPrintableASCII(if(is_heavy, heavy_meta_bytes, 0))], [])) AS metadata_values,
  'otel'                                                           AS source,
  concat('load-svc-', toString(th % 5))                            AS service_name,
  'langfuse-sdk'                                                   AS scope_name,
  'python'                                                         AS telemetry_sdk_language,
  'opentelemetry'                                                  AS telemetry_sdk_name,
  '1.38.0'                                                         AS telemetry_sdk_version,
  now64(6)                                                         AS created_at,
  now64(6)                                                         AS updated_at,
  now64(6)                                                         AS event_ts,
  toUInt8(0)                                                       AS is_deleted
FROM numbers(160000)  -- = traces_in_batch × spans_per_trace; table function args must be literals
SETTINGS
  max_block_size = 256;
```

Check the billed count with the same window logic as
`getBillableUnitCountsByProjectInWindow` (widen the window if the insert ran
more than an hour ago):

```sql
WITH window_units AS (
  SELECT project_id, event_type, event_id
  FROM billable_events
  WHERE project_id = '{{PROJECT_ID}}'
    AND ingested_at >= now() - INTERVAL 1 HOUR
    AND ingested_at <  now() + INTERVAL 1 MINUTE
)
SELECT event_type, uniqExact(event_id) AS units
FROM window_units
WHERE (project_id, event_type, event_id) NOT IN (
  SELECT project_id, event_type, event_id
  FROM billable_events
  WHERE project_id = '{{PROJECT_ID}}'
    AND ingested_at >= now() - INTERVAL 25 HOUR
    AND ingested_at <  now() - INTERVAL 1 HOUR
)
GROUP BY event_type WITH TOTALS
ORDER BY event_type;
-- expect observation 160000, trace 40000, total 200000
```

## Sanity-check queries

After a batch lands, these should all return numbers in the expected shape:

```sql
-- length distribution per project
SELECT
  project_id,
  quantile(0.50)(length(input)) p50,
  quantile(0.95)(length(input)) p95,
  quantile(0.99)(length(input)) p99,
  max(length(input))            mx
FROM traces FINAL
WHERE timestamp > now() - INTERVAL 1 DAY
GROUP BY project_id;

-- heavy-metadata fraction (should be ~5 %)
SELECT
  countIf(arrayExists(v -> length(v) > 100000, mapValues(metadata))) / count() AS heavy_frac
FROM traces FINAL
WHERE timestamp > now() - INTERVAL 1 DAY;

-- orphan check: every observation should resolve to a trace
SELECT count()
FROM observations o LEFT ANY JOIN traces t ON o.trace_id = t.id AND o.project_id = t.project_id
WHERE o.start_time > now() - INTERVAL 1 DAY AND t.id = '';

-- events_full: shape of the last hour's batches per project
-- (expect roots = traces, spans = traces × SPANS_PER_TRACE)
SELECT
  project_id,
  count()                                  spans,
  uniqExact(trace_id)                      traces,
  countIf(parent_span_id = '')             roots,
  quantile(0.95)(input_length)             p95_input,
  max(input_length)                        max_input,
  countIf(has(metadata_names, 'big_payload')) / count() heavy_frac
FROM events_full FINAL
WHERE project_id IN ('proj-load-a','proj-load-b','proj-load-c','proj-load-d')
  AND source = 'otel' AND created_at > now() - INTERVAL 1 HOUR
GROUP BY project_id;

-- events_full: orphan check, every non-root span resolves to its parent
SELECT count()
FROM events_full c
LEFT ANY JOIN (
  SELECT project_id, trace_id, span_id
  FROM events_full
  WHERE project_id IN ('proj-load-a','proj-load-b','proj-load-c','proj-load-d')
    AND created_at > now() - INTERVAL 1 HOUR
) p ON c.project_id = p.project_id AND c.trace_id = p.trace_id AND c.parent_span_id = p.span_id
WHERE c.project_id IN ('proj-load-a','proj-load-b','proj-load-c','proj-load-d')
  AND c.created_at > now() - INTERVAL 1 HOUR
  AND c.parent_span_id != '' AND p.span_id = '';

-- usage ledger: one 'observation' row per span, one 'trace' row per trace
SELECT
  project_id,
  event_type,
  count()                             rows,
  uniqExact(event_id)                 ids,
  formatReadableSize(sum(event_bytes)) bytes
FROM billable_events
WHERE project_id IN ('proj-load-a','proj-load-b','proj-load-c','proj-load-d')
  AND ingested_at > now() - INTERVAL 1 HOUR
GROUP BY project_id, event_type
ORDER BY project_id, event_type;
```
