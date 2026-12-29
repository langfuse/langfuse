/**
 * Single source of truth for the physical ClickHouse relations the Kysely
 * compiler targets. One table declaration drives the downstream views:
 *
 *  - `ClickHouseDatabase` — the Kysely row types (column autocomplete and typed
 *    comparisons).
 *  - `REGISTRY_COLUMN_NAMES` — every column name, which no FROM/JOIN alias
 *    may take (`shadowing.ts`).
 *  - `NUMERIC_BIND_TYPES` — the bind types `sum()` / `avg()` accept
 *    (`compiler.ts`).
 *  - `TABLE_BIND_TYPES` — the ClickHouse bind types the compiler uses when a
 *    value is compared to a known column (`compiler.ts`).
 *  - `DEDUP_SPECS` — who owns each table's dedup: nobody (`none`) or each
 *    read (`perRead`, enforced by `dedupChoice.ts`), and the key `"latest"`
 *    collapses on (`dedup.ts`).
 *
 * Deriving every view from one declaration keeps them from drifting apart.
 *
 * Column sets cover the relations the compiler targets, not a full schema
 * dump. Partition / sort keys stay unmodeled until a pass needs them.
 *
 * Every physical column of a registered table is either declared here or
 * listed in {@link UNMODELED_COLUMNS}. `query-ast-registry-ddl.servertest.ts`
 * checks both directions against the migrated ClickHouse schema:
 *
 *  - a declared column must exist with its declared type;
 *  - a column a migration adds fails until it is modeled or listed, and the
 *    failure prints the `defineTable` line to paste.
 */

import {
  AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY,
  AI_GATEWAY_MCP_SERVER_NAME_METADATA_KEY,
} from "../../features/ai-gateway/constants";

/**
 * ClickHouse column types the registry understands. Each maps to a TS row type
 * (for Kysely), a bind type (for the compiler) and a coarse runtime category
 * (for the `sum()` / `avg()` check).
 */
export type ChColumnType =
  | "String"
  | "Nullable(String)"
  | "Float64"
  | "Decimal(18,12)"
  | "DateTime('UTC')"
  | "DateTime64(3)"
  | "DateTime64(3, 'UTC')"
  | "DateTime64(6)"
  | "UInt8"
  | "UInt16"
  | "UInt32"
  | "UInt64"
  | "Bool"
  | "Nullable(UInt16)"
  | "Nullable(DateTime64(6))"
  | "Array(String)"
  | "Map(String, UInt64)"
  | "Map(String, Decimal(18,12))"
  | "Map(String, String)"
  | "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))"
  | "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))"
  | "Array(Tuple(facet_id String, facet_version UInt32, trace_id String, session_id String))"
  | "Array(Float64)"
  | "Array(Float32)"
  | "Array(BFloat16)"
  | "Nullable(Float32)"
  | "Enum8('not_applicable' = 1, 'insufficient_input' = 2, 'complete' = 3, 'empty_input' = 4, 'input_too_large' = 5)"
  | "Enum8('initial' = 1, 'online' = 2)";

/** One `skills_available` element, read as an object keyed by tuple name. */
type SkillRef = {
  langfuseSkillId: string | null;
  skillVersion: number | null;
  skillName: string;
};

/**
 * One `topics.representative_summaries` element, read as an object keyed by
 * tuple name: the facet summary that represents the topic.
 */
type RepresentativeSummaryRef = {
  facet_id: string;
  facet_version: number;
  trace_id: string;
  session_id: string;
};

/**
 * Value names of an `Enum8(…)` type as the registry spells it, so the TS
 * union follows the spelling the DDL servertest checks:
 * `EnumNames<"Enum8('initial' = 1, 'online' = 2)">` → `"initial" | "online"`.
 * Reads `'<name>' = <value>` entries separated by `, `; a name containing a
 * quote is not parsed. Anything other than `Enum8(…)` → `never`.
 */
type EnumNames<T extends string> = T extends `Enum8(${infer Entries})`
  ? EnumEntryNames<Entries>
  : never;

/** Names of `'a' = 1, 'b' = 2`, one entry per recursion step. */
type EnumEntryNames<Entries extends string> =
  Entries extends `'${infer Name}' = ${string}, ${infer Rest}`
    ? Name | EnumEntryNames<Rest>
    : Entries extends `'${infer Name}' = ${string}`
      ? Name
      : never;

/**
 * Logical TS type of a column: the value a caller binds, and what a result
 * value means once parsed. Not the wire type: `JSONEachRow` returns
 * `DateTime` / `DateTime64` as a `YYYY-MM-DD hh:mm:ss[.ffffff]` string. Type
 * raw query results with `WireRow`, which maps `Date` to `string`.
 */
type TsTypeOfColumn<T extends ChColumnType> = T extends "String"
  ? string
  : T extends "Nullable(String)"
    ? string | null
    : T extends "Float64" | "Decimal(18,12)"
      ? number
      : T extends "UInt8" | "UInt16" | "UInt32" | "UInt64"
        ? number
        : T extends "Bool"
          ? boolean
          : T extends "Nullable(UInt16)"
            ? number | null
            : T extends
                  | "DateTime('UTC')"
                  | "DateTime64(3)"
                  | "DateTime64(3, 'UTC')"
                  | "DateTime64(6)"
              ? Date
              : T extends "Nullable(DateTime64(6))"
                ? Date | null
                : T extends "Array(String)"
                  ? string[]
                  : T extends
                        | "Map(String, UInt64)"
                        | "Map(String, Decimal(18,12))"
                    ? Record<string, number>
                    : T extends "Map(String, String)"
                      ? Record<string, string>
                      : T extends "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))"
                        ? SkillRef[]
                        : T extends "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))"
                          ? (SkillRef & { filePath: string })[]
                          : T extends "Array(Tuple(facet_id String, facet_version UInt32, trace_id String, session_id String))"
                            ? RepresentativeSummaryRef[]
                            : T extends
                                  | "Array(Float64)"
                                  | "Array(Float32)"
                                  | "Array(BFloat16)"
                              ? number[]
                              : T extends "Nullable(Float32)"
                                ? number | null
                                : T extends `Enum8(${string})`
                                  ? EnumNames<T>
                                  : never;

/** Coarse runtime category of a column type; `NUMERIC_BIND_TYPES` keeps the `number` ones. */
type ColumnDataType = "string" | "number" | "date" | "array" | "map";

const RUNTIME_TYPE: Record<ChColumnType, ColumnDataType> = {
  String: "string",
  "Nullable(String)": "string",
  Float64: "number",
  "Decimal(18,12)": "number",
  UInt8: "number",
  UInt16: "number",
  UInt32: "number",
  UInt64: "number",
  // ClickHouse stores Bool as UInt8, so numeric aggregates accept it.
  Bool: "number",
  "Nullable(UInt16)": "number",
  "DateTime('UTC')": "date",
  "DateTime64(3)": "date",
  "DateTime64(3, 'UTC')": "date",
  "DateTime64(6)": "date",
  "Nullable(DateTime64(6))": "date",
  "Array(String)": "array",
  "Map(String, UInt64)": "map",
  "Map(String, Decimal(18,12))": "map",
  "Map(String, String)": "map",
  "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))":
    "array",
  "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))":
    "array",
  "Array(Tuple(facet_id String, facet_version UInt32, trace_id String, session_id String))":
    "array",
  "Array(Float64)": "array",
  "Array(Float32)": "array",
  "Array(BFloat16)": "array",
  "Nullable(Float32)": "number",
  // An enum reads and binds as its value name, so it aggregates like a
  // String. ORDER BY sorts it by the numeric value: `origin DESC` puts
  // `online` (2) before `initial` (1).
  "Enum8('not_applicable' = 1, 'insufficient_input' = 2, 'complete' = 3, 'empty_input' = 4, 'input_too_large' = 5)":
    "string",
  "Enum8('initial' = 1, 'online' = 2)": "string",
};

/**
 * One item of a table's engine sort key: a column (`"id"`), or the day of a
 * date column (`{ toDate: "timestamp" }` for `toDate(timestamp)`).
 */
export type LatestKeyItem<Col extends string = string> =
  | Col
  | { readonly toDate: Col };

/**
 * Who collapses a table's row versions at read time.
 *
 *  - `none` — nothing to collapse: rows are treated as immutable at read time
 *    (`events_core` / `events_full`), or the engine keeps no versions
 *    (`billable_events`, a plain MergeTree). No FINAL, no LIMIT BY.
 *  - `perRead` — a ReplacingMergeTree whose reads collapse versions
 *    differently per query. Every select reading it states its choice:
 *    `dedup(tables, "final")`, `dedup(tables, "latest")` or
 *    `withoutDedup(tables, reason)`; `dedupChoice.ts` rejects a select that
 *    states none, and `dedup.ts` lowers both `dedup` modes.
 *
 * `latest` is what `"latest"` collapses on, the engine's own key and
 * version, so that it keeps the row FINAL keeps except on a version tie (two
 * versions of one key with the same `version` value: FINAL keeps the row
 * inserted last, `"latest"` either one; a table created with
 * `enable_block_number_column`, like `scores`, could break the tie by
 * insertion order too, ordering on `_block_number desc, _block_offset desc`) and on
 * `is_deleted = 1`, which `"latest"` ignores and nothing writes:
 *  - `key` — the engine `ORDER BY` without `project_id`, which tenancy pins;
 *  - `version` — the first `ReplacingMergeTree(<version>, …)` argument.
 *
 * A table whose engine key the registry cannot spell (a `toStartOfHour`
 * item, an unmodeled column) declares no `latest`, and `"latest"` on it
 * fails tsc and the compile.
 *
 * `Col` limits `key` and `version` to the table's column names;
 * `defineTable` passes them, so naming an undeclared column fails tsc.
 */
export type DedupSpec<Col extends string = string> =
  | { strategy: "none" }
  | {
      strategy: "perRead";
      latest?: {
        key: readonly LatestKeyItem<Col>[];
        version: Col;
      };
    };

/**
 * One registry table. The `Dedup` parameter keeps each table's own strategy
 * in the registry's type (`{ strategy: "perRead" }`, not `DedupSpec`), so
 * {@link PerReadDedupTable} and {@link LatestDedupTable} can pick the
 * tables by it; its `latest` may name only the table's own columns.
 */
function defineTable<
  const Cols extends Record<string, ChColumnType>,
  Dedup extends DedupSpec<keyof Cols & string>,
>(spec: {
  columns: Cols;
  /** Required, so registering a table decides who owns its dedup. */
  dedup: Dedup;
}) {
  return {
    columns: spec.columns,
    dedup: spec.dedup,
  };
}

const EVENTS_COLUMNS = {
  environment: "String",
  project_id: "String",
  start_time: "DateTime64(6)",
  span_id: "String",
  trace_id: "String",
  event_ts: "DateTime64(6)",
  type: "String",
  total_cost: "Decimal(18,12)",
  experiment_id: "String",
  prompt_id: "String",
  prompt_name: "String",
  prompt_version: "Nullable(UInt16)",
  usage_details: "Map(String, UInt64)",
  cost_details: "Map(String, Decimal(18,12))",
  ingestion_sdk_name: "String",
  ingestion_sdk_version: "String",
  telemetry_sdk_language: "String",
  source: "String",
  is_deleted: "UInt8",
  metadata_names: "Array(String)",
  metadata_values: "Array(String)",
  user_id: "String",
  session_id: "String",
  name: "String",
  parent_span_id: "String",
  end_time: "Nullable(DateTime64(6))",
  tags: "Array(String)",
  input: "String",
  output: "String",
  tool_calls: "Array(String)",
  tool_call_names: "Array(String)",
  experiment_item_expected_output: "String",
  experiment_item_metadata_names: "Array(String)",
  experiment_item_metadata_values: "Array(String)",
  version: "String",
  release: "String",
  trace_name: "String",
  level: "String",
  status_message: "String",
  completion_start_time: "Nullable(DateTime64(6))",
  is_app_root: "Bool",
  bookmarked: "Bool",
  public: "Bool",
  model_id: "String",
  provided_model_name: "String",
  model_parameters: "String",
  provided_usage_details: "Map(String, UInt64)",
  provided_cost_details: "Map(String, Decimal(18,12))",
  calculated_input_cost: "Decimal(18,12)",
  calculated_output_cost: "Decimal(18,12)",
  calculated_total_cost: "Decimal(18,12)",
  usage_pricing_tier_id: "Nullable(String)",
  usage_pricing_tier_name: "Nullable(String)",
  tool_definitions: "Map(String, String)",
  input_length: "UInt64",
  output_length: "UInt64",
  evaluator_id: "String",
  evaluation_rule_id: "String",
  evaluator_execution_is_test: "Bool",
  experiment_name: "String",
  experiment_metadata_names: "Array(String)",
  experiment_metadata_values: "Array(String)",
  experiment_description: "String",
  experiment_dataset_id: "String",
  experiment_item_id: "String",
  experiment_item_version: "Nullable(DateTime64(6))",
  experiment_item_root_span_id: "String",
  service_name: "String",
  service_version: "String",
  scope_name: "String",
  scope_version: "String",
  telemetry_sdk_name: "String",
  telemetry_sdk_version: "String",
  blob_storage_file_path: "String",
  event_bytes: "UInt64",
  created_at: "DateTime64(6)",
  updated_at: "DateTime64(6)",
  ingestion_api_key: "String",
  skills_available:
    "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))",
  skills_resource_loaded:
    "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))",
} as const satisfies Record<string, ChColumnType>;

/**
 * How `events_core` cuts a column, read on `events_full`:
 * - `text`: `leftUTF8(x, 200)`;
 * - `elements`: `arrayMap(v -> leftUTF8(v, 200), x)`;
 * - `length`: `lengthUTF8(leftUTF8(of, 200))`, materialized from the cut
 *   `of` column.
 *
 * Either shape, told apart by `cut`: only a `length` entry has `of`, and it
 * must name an events column (`{ cut: "length" }` alone or `{ cut: "text",
 * of: … }` in {@link EVENTS_CORE_TRUNCATIONS} fails to compile).
 */
export type EventsCoreTruncation =
  | { cut: "text" | "elements" }
  | { cut: "length"; of: keyof typeof EVENTS_COLUMNS };

/**
 * Columns whose `events_core` copy differs from `events_full`, and how
 * `events_core_mv` cuts each one to its first 200 code points
 * (`EVENTS_CORE_TRUNCATION_LIMIT`). `schema.unit.test.ts` holds it to the cuts
 * of the latest `events_core_mv` query and the `events_core` materialized
 * lengths in `clickhouse/migrations/canonical`.
 */
export const EVENTS_CORE_TRUNCATIONS = {
  input: { cut: "text" },
  output: { cut: "text" },
  metadata_values: { cut: "elements" },
  input_length: { cut: "length", of: "input" },
  output_length: { cut: "length", of: "output" },
} as const satisfies Partial<
  Record<keyof typeof EVENTS_COLUMNS, EventsCoreTruncation>
>;

/** The columns of {@link EVENTS_CORE_TRUNCATIONS}. */
export const EVENTS_CORE_TRUNCATED_COLUMNS: ReadonlySet<string> = new Set(
  Object.keys(EVENTS_CORE_TRUNCATIONS),
);

/** The {@link LARGE_VALUE_COLUMNS} of the logical events relations. */
const EVENTS_LARGE_VALUE_COLUMNS = [
  "metadata_values",
  "input",
  "output",
  "tool_calls",
  "tool_definitions",
  "experiment_item_expected_output",
  "experiment_metadata_values",
  "experiment_item_metadata_values",
] as const satisfies ReadonlyArray<keyof typeof EVENTS_COLUMNS>;

/**
 * Columns whose values are unbounded in number and length: metadata values
 * and payloads.
 * - `largeGroupings.ts` rejects a GROUP BY, DISTINCT, LIMIT BY or PARTITION
 *   BY key that carries one of them, unless the compile opts in.
 * - Keyed by logical relation; each entry lists only that relation's modeled
 *   columns.
 * - Metadata keys (`metadata_names`) and tool names stay off: they are short
 *   and few.
 */
const LARGE_VALUE_COLUMNS = {
  events: EVENTS_LARGE_VALUE_COLUMNS,
  events_truncated: EVENTS_LARGE_VALUE_COLUMNS,
  traces: ["metadata", "input", "output"],
  scores: ["metadata"],
  topics: ["metadata"],
  topic_facet_summaries: ["metadata"],
} as const satisfies {
  [T in keyof ClickHouseDatabase]?: ReadonlyArray<keyof ClickHouseDatabase[T]>;
};

/** {@link LARGE_VALUE_COLUMNS} as sets: `LARGE_VALUE_COLUMN_SETS.scores.has("metadata")`. */
export const LARGE_VALUE_COLUMN_SETS: Record<
  string,
  ReadonlySet<string>
> = lookupTable(
  Object.entries(LARGE_VALUE_COLUMNS).map(([table, columns]) => [
    table,
    new Set<string>(columns),
  ]),
);

/**
 * Events metadata keys whose values are short on AI gateway spans, where the
 * gateway overwrites what the caller sent: the key owner's user id, and the
 * MCP server name (at most 32 characters, checked by the gateway). Ingestion keeps these keys on
 * other spans, so a direct upload can set any value: every reader of one
 * must also filter to gateway spans.
 * - `largeGroupings.ts` lets a key read the value of one of them, looked up
 *   with `metadataValue` / `firstMetadataValue` by a constant name on a
 *   table's `metadata_values`, whether or not the read is filtered to
 *   gateway spans.
 * - Any other metadata value stays a large value.
 */
export const SHORT_METADATA_KEYS: ReadonlySet<string> = new Set([
  AI_GATEWAY_KEY_OWNER_USER_ID_METADATA_KEY,
  AI_GATEWAY_MCP_SERVER_NAME_METADATA_KEY,
]);

const TABLE_REGISTRY = {
  traces: defineTable({
    columns: {
      environment: "String",
      project_id: "String",
      timestamp: "DateTime64(3)",
      id: "String",
      name: "String",
      user_id: "Nullable(String)",
      metadata: "Map(String, String)",
      release: "Nullable(String)",
      version: "Nullable(String)",
      public: "Bool",
      bookmarked: "Bool",
      tags: "Array(String)",
      input: "Nullable(String)",
      output: "Nullable(String)",
      session_id: "Nullable(String)",
      created_at: "DateTime64(3)",
      updated_at: "DateTime64(3)",
      event_ts: "DateTime64(3)",
      is_deleted: "UInt8",
    },
    // `0001_traces`: ReplacingMergeTree(event_ts, is_deleted),
    // ORDER BY (project_id, toDate(timestamp), id).
    dedup: {
      strategy: "perRead",
      latest: { key: [{ toDate: "timestamp" }, "id"], version: "event_ts" },
    },
  }),
  // The legacy table, read only by the legacy write mode's environment list
  // (`environments.ts`). No `latest` key: nothing reads it with `"latest"`.
  observations: defineTable({
    columns: {
      environment: "String",
      project_id: "String",
      start_time: "DateTime64(3)",
      trace_id: "String",
      cost_details: "Map(String, Decimal(18,12))",
      usage_details: "Map(String, UInt64)",
    },
    // `0002_observations`: ReplacingMergeTree(event_ts, is_deleted).
    dedup: { strategy: "perRead" },
  }),
  events_core: defineTable({
    columns: EVENTS_COLUMNS,
    // Immutable at read time. Do not inject LIMIT BY or FINAL.
    dedup: { strategy: "none" },
  }),
  // Same projection as events_core with full I/O. Tenanted and immutable
  // for the same reasons; selected when a point-read needs untruncated
  // input/output or metadata.
  events_full: defineTable({
    columns: EVENTS_COLUMNS,
    dedup: { strategy: "none" },
  }),
  // Logical relation over events_core / events_full. The routing pass
  // (`eventsRouting.ts`) replaces it with one of them before any other pass
  // runs, so ClickHouse never sees this name.
  events: defineTable({
    columns: EVENTS_COLUMNS,
    dedup: { strategy: "none" },
  }),
  // Logical relation for reading the truncated copy on purpose
  // (input/output/metadata previews): routing compiles it to events_core
  // unless its WHERE needs events_full, and then cuts what it reads outside
  // that WHERE (README, `eventsRouting.ts`).
  events_truncated: defineTable({
    columns: EVENTS_COLUMNS,
    dedup: { strategy: "none" },
  }),
  scores: defineTable({
    columns: {
      id: "String",
      environment: "String",
      project_id: "String",
      timestamp: "DateTime64(3)",
      event_ts: "DateTime64(3)",
      created_at: "DateTime64(3)",
      updated_at: "DateTime64(3)",
      data_type: "String",
      trace_id: "Nullable(String)",
      session_id: "Nullable(String)",
      observation_id: "Nullable(String)",
      dataset_run_id: "Nullable(String)",
      name: "String",
      value: "Float64",
      source: "String",
      comment: "Nullable(String)",
      author_user_id: "Nullable(String)",
      config_id: "Nullable(String)",
      string_value: "Nullable(String)",
      queue_id: "Nullable(String)",
      execution_trace_id: "Nullable(String)",
      is_deleted: "UInt8",
      metadata: "Map(String, String)",
      evaluator_id: "String",
      evaluation_rule_id: "String",
    },
    // `0003_scores`: ReplacingMergeTree(event_ts, is_deleted),
    // ORDER BY (project_id, toDate(timestamp), name, id).
    dedup: {
      strategy: "perRead",
      latest: {
        key: [{ toDate: "timestamp" }, "name", "id"],
        version: "event_ts",
      },
    },
  }),
  // Per read: definition reads take `LIMIT 1 BY project_id, id`; the naming
  // cost sum reads every row.
  topics: defineTable({
    columns: {
      project_id: "String",
      id: "String",
      stable_id: "String",
      created_by_run_id: "String",
      created_at: "DateTime64(3, 'UTC')",
      name: "String",
      description: "String",
      radius: "Float64",
      labels: "Array(String)",
      cost_details: "Map(String, Decimal(18,12))",
      metadata: "String",
      centroid: "Array(Float64)",
      representative_summaries:
        "Array(Tuple(facet_id String, facet_version UInt32, trace_id String, session_id String))",
      parent_stable_id: "String",
      type: "String",
    },
    // `0059_finalize_topic_tables`: ReplacingMergeTree(created_at),
    // ORDER BY (project_id, toDate(created_at), id).
    dedup: {
      strategy: "perRead",
      latest: { key: [{ toDate: "created_at" }, "id"], version: "created_at" },
    },
  }),
  // Per read: latest-summary reads collapse by facet and trace; cost sums and
  // counts read every row.
  topic_facet_summaries: defineTable({
    columns: {
      project_id: "String",
      facet_id: "String",
      facet_version: "UInt32",
      trace_id: "String",
      session_id: "String",
      unit_hash: "UInt64",
      unit_type: "String",
      rule_ids: "Array(String)",
      environment: "String",
      trace_name: "String",
      unit_start_time: "DateTime64(3, 'UTC')",
      trigger_type: "String",
      execution_id: "String",
      summary: "String",
      labels: "Array(String)",
      transcript_id: "String",
      transcript_version: "String",
      transcript_bytes: "UInt32",
      summary_model: "String",
      embedding_model: "String",
      provided_usage_details: "Map(String, UInt64)",
      usage_details: "Map(String, UInt64)",
      provided_cost_details: "Map(String, Decimal(18,12))",
      cost_details: "Map(String, Decimal(18,12))",
      total_cost: "Decimal(18,12)",
      created_at: "DateTime64(3, 'UTC')",
      metadata: "String",
      processing_state:
        "Enum8('not_applicable' = 1, 'insufficient_input' = 2, 'complete' = 3, 'empty_input' = 4, 'input_too_large' = 5)",
      embedding: "Array(BFloat16)",
    },
    // `0059_finalize_topic_tables`: ReplacingMergeTree(created_at), ORDER BY
    // (project_id, toStartOfHour(unit_start_time), facet_id, …). The engine
    // key holds a `toStartOfHour` item, which `LatestKeyItem` cannot spell.
    dedup: { strategy: "perRead" },
  }),
  // Per read: each read keys the latest row its own way (per source, per run
  // and trace).
  topic_assignments: defineTable({
    columns: {
      project_id: "String",
      facet_id: "String",
      rule_id: "String",
      clustering_run_id: "String",
      facet_version: "UInt32",
      trace_id: "String",
      session_id: "String",
      environment: "String",
      trace_name: "String",
      unit_start_time: "DateTime64(3, 'UTC')",
      summary_processed_at: "DateTime64(3, 'UTC')",
      topic_stable_id: "String",
      topic_id: "String",
      created_at: "DateTime64(3, 'UTC')",
      unit_hash: "UInt64",
      distance: "Nullable(Float32)",
      runner_up_distance: "Nullable(Float32)",
      origin: "Enum8('initial' = 1, 'online' = 2)",
      coordinates: "Array(Float32)",
    },
    // `0059_finalize_topic_tables`: ReplacingMergeTree(created_at), ORDER BY
    // (…, toStartOfHour(unit_start_time), unit_hash, origin). The engine key
    // holds unmodeled columns and a `toStartOfHour` item.
    dedup: { strategy: "perRead" },
  }),
  // Narrow copy of `topic_assignments` ordered by unit time, filled by
  // `topic_assignments_by_trace_mv`. Per read: the reads key the latest row
  // per facet, rule and trace themselves (`LIMIT 1 BY`).
  topic_assignments_by_trace: defineTable({
    columns: {
      project_id: "String",
      unit_start_time: "DateTime64(3, 'UTC')",
      facet_id: "String",
      rule_id: "String",
      trace_id: "String",
      session_id: "String",
      clustering_run_id: "String",
      topic_stable_id: "String",
      topic_id: "String",
      origin: "Enum8('initial' = 1, 'online' = 2)",
      created_at: "DateTime64(3, 'UTC')",
    },
    // `0059_finalize_topic_tables`: ReplacingMergeTree(created_at), ORDER BY
    // (project_id, toStartOfMinute(unit_start_time), …). The engine key
    // holds a `toStartOfMinute` item, which `LatestKeyItem` cannot spell.
    dedup: { strategy: "perRead" },
  }),
  // Append-only billing ledger, one row per ingestion of a billable unit
  // (`0057_create_billable_events`, a plain MergeTree, so no versions to
  // collapse): readers that count units deduplicate themselves (`uniq` over
  // event type and id). Only the columns the dashboard view reads;
  // `event_type` and `environment` are `LowCardinality(String)`, an encoding
  // the registry does not model.
  billable_events: defineTable({
    columns: {
      ingested_at: "DateTime('UTC')",
      project_id: "String",
      event_type: "String",
      event_id: "String",
      environment: "String",
    },
    dedup: { strategy: "none" },
  }),
} as const;

type RowOf<Cols extends Record<string, ChColumnType>> = {
  [C in keyof Cols]: TsTypeOfColumn<Cols[C]>;
};

/**
 * Relations only the routing pass may name. Call sites read the logical
 * `events` / `events_truncated` instead.
 */
export const PHYSICAL_EVENTS_TABLES: ReadonlySet<string> = new Set([
  "events_core",
  "events_full",
] satisfies ReadonlyArray<keyof typeof TABLE_REGISTRY>);

/** Logical relations the routing pass replaces with a physical events table. */
export const LOGICAL_EVENTS_TABLES: ReadonlySet<string> = new Set([
  "events",
  "events_truncated",
] satisfies ReadonlyArray<keyof typeof TABLE_REGISTRY>);

type RowOfTable<T extends keyof typeof TABLE_REGISTRY> = RowOf<
  (typeof TABLE_REGISTRY)[T]["columns"]
>;

// Named interfaces so type errors print `EventsRow` instead of every column.
/** Row of the logical `events` and `events_truncated` relations. */
export interface EventsRow extends RowOfTable<"events"> {}
export interface TracesRow extends RowOfTable<"traces"> {}
export interface ObservationsRow extends RowOfTable<"observations"> {}
export interface ScoresRow extends RowOfTable<"scores"> {}
export interface TopicsRow extends RowOfTable<"topics"> {}
export interface TopicFacetSummariesRow extends RowOfTable<"topic_facet_summaries"> {}
export interface TopicAssignmentsRow extends RowOfTable<"topic_assignments"> {}
export interface TopicAssignmentsByTraceRow extends RowOfTable<"topic_assignments_by_trace"> {}
export interface BillableEventsRow extends RowOfTable<"billable_events"> {}

type DatabaseTable = Exclude<
  keyof typeof TABLE_REGISTRY,
  "events_core" | "events_full"
>;

/** Kysely row types, without the physical events tables. */
export type ClickHouseDatabase = {
  traces: TracesRow;
  observations: ObservationsRow;
  events: EventsRow;
  events_truncated: EventsRow;
  scores: ScoresRow;
  topics: TopicsRow;
  topic_facet_summaries: TopicFacetSummariesRow;
  topic_assignments: TopicAssignmentsRow;
  topic_assignments_by_trace: TopicAssignmentsByTraceRow;
  billable_events: BillableEventsRow;
};

// Fails to compile when `ClickHouseDatabase` misses a registry table, names
// one the registry lacks, or its row type drifts from the registry columns.
type RegistryDatabase = { [T in DatabaseTable]: RowOfTable<T> };
type AssertTrue<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;
type _DatabaseCoversRegistry = AssertTrue<
  Extends<ClickHouseDatabase, RegistryDatabase>
>;
type _RegistryCoversDatabase = AssertTrue<
  Extends<RegistryDatabase, ClickHouseDatabase>
>;

/**
 * Declared ClickHouse type per column, per physical registry table. A
 * servertest checks it against `system.columns` of the migrated database. The
 * logical events relations have no table of their own; their columns are
 * `events_core`'s and `events_full`'s.
 */
export const TABLE_COLUMN_TYPES: Record<
  string,
  Record<string, ChColumnType>
> = lookupTable(
  Object.entries(TABLE_REGISTRY)
    .filter(([table]) => !LOGICAL_EVENTS_TABLES.has(table))
    .map(([table, spec]) => [table, spec.columns]),
);

/**
 * Physical columns of each registry table that are deliberately not
 * queryable through the AST. A column moves out of this list into the
 * table's `defineTable` columns when a query needs it. Keyed by every
 * physical registry table, so registering a table forces a decision for its
 * columns; the servertest fails on an entry that is also modeled or missing
 * from ClickHouse.
 */
export const UNMODELED_COLUMNS: Record<
  Exclude<keyof typeof TABLE_REGISTRY, "events" | "events_truncated">,
  readonly string[]
> = {
  traces: [],
  observations: [
    "id",
    "type",
    "parent_observation_id",
    "end_time",
    "name",
    "metadata",
    "level",
    "status_message",
    "version",
    "input",
    "output",
    "provided_model_name",
    "internal_model_id",
    "model_parameters",
    "provided_usage_details",
    "provided_cost_details",
    "total_cost",
    "completion_start_time",
    "prompt_id",
    "prompt_name",
    "prompt_version",
    "created_at",
    "updated_at",
    "event_ts",
    "is_deleted",
    "usage_pricing_tier_id",
    "usage_pricing_tier_name",
    "tool_definitions",
    "tool_calls",
    "tool_call_names",
  ],
  events_core: [],
  events_full: [],
  scores: [
    "long_string_value",
    "ingestion_api_key",
    "ingestion_sdk_name",
    "ingestion_sdk_version",
  ],
  topics: [],
  // The `calculated_*_cost` columns stay out until a read needs them.
  topic_facet_summaries: [
    "calculated_input_cost",
    "calculated_output_cost",
    "calculated_total_cost",
  ],
  topic_assignments: [],
  topic_assignments_by_trace: [],
  billable_events: ["event_time", "event_bytes"],
};

/**
 * Column names of all registry tables together. The shadowing pass rejects a
 * FROM/JOIN alias in this set: ClickHouse may read `<alias>.<field>` as a
 * subcolumn of the column with that name.
 */
export const REGISTRY_COLUMN_NAMES: ReadonlySet<string> = new Set(
  Object.values(TABLE_REGISTRY).flatMap((spec) => Object.keys(spec.columns)),
);

/** Every registry relation name, the logical events relations included. */
export const REGISTRY_TABLES: ReadonlySet<string> = new Set(
  Object.keys(TABLE_REGISTRY),
);

/** Derived per-table dedup owners, keyed by table name. */
export const DEDUP_SPECS: Record<string, DedupSpec> = lookupTable(
  Object.entries(TABLE_REGISTRY).map(([name, spec]) => [name, spec.dedup]),
);

/**
 * The registry tables declared `perRead`, whose every read states its dedup:
 * `"scores"` is one, `"events"` (`none`) is not.
 */
export type PerReadDedupTable = {
  [
    T in keyof typeof TABLE_REGISTRY
  ]: (typeof TABLE_REGISTRY)[T]["dedup"] extends {
    strategy: "perRead";
  }
    ? T
    : never;
}[keyof typeof TABLE_REGISTRY];

/**
 * The `perRead` tables that declare a `latest` key, which
 * `dedup(tables, "latest")` takes: `"scores"` is one,
 * `"topic_assignments"` (`perRead`, no key) is not.
 */
export type LatestDedupTable = {
  [
    T in keyof typeof TABLE_REGISTRY
  ]: (typeof TABLE_REGISTRY)[T]["dedup"] extends {
    strategy: "perRead";
    latest: object;
  }
    ? T
    : never;
}[keyof typeof TABLE_REGISTRY];

/** The last second a `DateTime` holds: 2106-02-07 06:28:15 UTC. */
export const DATETIME_MAX_SECONDS = 2 ** 32 - 1;

/**
 * ClickHouse bind type for a JS value compared against this column. Wider than
 * the coarse {@link RUNTIME_TYPE} category, so an integer literal compared
 * to `value` still becomes `{p:Float64}`.
 */
const BIND_TYPE: Record<ChColumnType, string> = {
  String: "String",
  Float64: "Float64",
  "Decimal(18,12)": "Decimal(18, 12)",
  UInt8: "UInt8",
  UInt16: "UInt16",
  UInt32: "UInt32",
  UInt64: "UInt64",
  Bool: "Bool",
  // A bound value is never NULL; NULL checks compile to `IS NULL`.
  "Nullable(String)": "String",
  "Nullable(UInt16)": "UInt16",
  "DateTime('UTC')": "DateTime('UTC')",
  "DateTime64(3)": "DateTime64(3)",
  // Binds with the zone, so the UTC string of a `Date` parses as UTC on any
  // server timezone.
  "DateTime64(3, 'UTC')": "DateTime64(3, 'UTC')",
  "DateTime64(6)": "DateTime64(6)",
  "Nullable(DateTime64(6))": "DateTime64(6)",
  "Array(String)": "Array(String)",
  "Map(String, UInt64)": "Map(String, UInt64)",
  "Map(String, Decimal(18,12))": "Map(String, Decimal(18, 12))",
  "Map(String, String)": "Map(String, String)",
  "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))":
    "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))",
  "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))":
    "Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))",
  "Array(Tuple(facet_id String, facet_version UInt32, trace_id String, session_id String))":
    "Array(Tuple(facet_id String, facet_version UInt32, trace_id String, session_id String))",
  "Array(Float64)": "Array(Float64)",
  "Array(Float32)": "Array(Float32)",
  "Array(BFloat16)": "Array(BFloat16)",
  "Nullable(Float32)": "Float32",
  // ClickHouse compares an enum to its value name, so a caller's name binds
  // as a String. A name the enum lacks matches no row; a numeric string
  // matches the value with that number ('3' matches 'complete').
  "Enum8('not_applicable' = 1, 'insufficient_input' = 2, 'complete' = 3, 'empty_input' = 4, 'input_too_large' = 5)":
    "String",
  "Enum8('initial' = 1, 'online' = 2)": "String",
};

/**
 * Bind types of the numeric registry column types, the ones `sum()` / `avg()`
 * accept: `Float64` and `UInt16` are in, `Map(String, String)` is not.
 */
export const NUMERIC_BIND_TYPES: ReadonlySet<string> = new Set(
  Object.values(TABLE_REGISTRY).flatMap((table) =>
    Object.values(table.columns).flatMap((chType) =>
      RUNTIME_TYPE[chType] === "number" ? [BIND_TYPE[chType]] : [],
    ),
  ),
);

/** Bind type per column, per registry table. */
export const TABLE_BIND_TYPES: Record<
  string,
  Record<string, string>
> = perTableColumns(BIND_TYPE);

/**
 * Registry columns mapped through `byType`, per table:
 * `perTableColumns(BIND_TYPE).scores.value` → `"Float64"`.
 */
function perTableColumns<V>(
  byType: Record<ChColumnType, V>,
): Record<string, Record<string, V>> {
  return lookupTable(
    Object.entries(TABLE_REGISTRY).map(([table, spec]) => [
      table,
      lookupTable(
        Object.entries(spec.columns).map(([name, chType]) => [
          name,
          byType[chType],
        ]),
      ),
    ]),
  );
}

/**
 * `Object.fromEntries` without `Object.prototype`, so a lookup by a name such
 * as `constructor` or `toString` finds nothing instead of an inherited
 * function: `lookupTable([["traces", 1]]).constructor` → undefined.
 */
export function lookupTable<V>(
  entries: Iterable<readonly [string, V]>,
): Record<string, V> {
  return Object.assign(Object.create(null), Object.fromEntries(entries));
}
