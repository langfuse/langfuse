import type { ClickHouseSettings } from "@clickhouse/client";
import { BatchExportFileFormat } from "../../../features/batchExport/types";
import { quoteClickhouseIdentifier } from "../../clickhouse/clickhouseIdentifiers";

/** One output column: its file name, its SQL, and whether CSV writes it as JSON text. */
type OutputColumn = { name: string; sql: string; jsonTextInCsv?: boolean };

const SCORE_NAME_PARAM_PREFIX = "exportScoreName";

/**
 * Every relation name of the export query: this wrapper's and
 * `buildEventsBlobExportStreamQuery`'s. A score name becomes an output alias,
 * so a score named like one of these gets no column, as it would shadow the
 * relation. All carry the `__lf_` prefix, so a real score rarely matches.
 *
 * @knipignore Keep this export; the guard test checks it against the compiled query.
 */
export const EVENTS_BATCH_EXPORT_RELATION_NAMES: ReadonlySet<string> = new Set([
  "__lf_e",
  "__lf_s",
  "__lf_ts",
  "__lf_scores_agg",
  "__lf_trace_scores_agg",
  "__lf_scores",
  "__lf_tmp",
  "__lf_export_rows",
  "__lf_r",
]);

/** The score array of one name, as either of the two types it can take. */
const SCORE_VARIANT_TYPE = "Variant(Array(Float64), Array(String))";

/**
 * Per file format: the ClickHouse output format, its format-specific
 * settings, and whether maps, arrays and scores are written as JSON text.
 * Keyed by every `BatchExportFileFormat`, so a new format fails the build here.
 */
const FILE_FORMATS = {
  [BatchExportFileFormat.CSV]: {
    format: "CSVWithNames",
    settings: { format_csv_null_representation: "" },
    nestedAsJsonText: true,
  },
  [BatchExportFileFormat.JSON]: {
    format: "JSONEachRow",
    settings: { output_format_json_array_of_rows: 1 },
    nestedAsJsonText: false,
  },
  [BatchExportFileFormat.JSONL]: {
    format: "JSONEachRow",
    settings: { output_format_json_array_of_rows: 0 },
    nestedAsJsonText: false,
  },
} as const satisfies Record<
  BatchExportFileFormat,
  {
    format: "CSVWithNames" | "JSONEachRow";
    settings: ClickHouseSettings;
    nestedAsJsonText: boolean;
  }
>;

/**
 * The fixed columns of an events export file, in the order of
 * `processEventRow` (worker `event-stream.ts`). CSV writes maps and arrays as
 * JSON text, like the JS CSV transform.
 */
const FIXED_COLUMNS: OutputColumn[] = [
  { name: "id", sql: "__lf_r.id" },
  { name: "traceId", sql: "__lf_r.trace_id" },
  // `normalizeEventsTraceName`: an empty trace name exports as null.
  { name: "traceName", sql: "nullIf(__lf_r.trace_name, '')" },
  { name: "type", sql: "__lf_r.type" },
  { name: "name", sql: "__lf_r.name" },
  { name: "startTime", sql: "__lf_r.start_time" },
  { name: "endTime", sql: "__lf_r.end_time" },
  { name: "completionStartTime", sql: "__lf_r.completion_start_time" },
  { name: "environment", sql: "__lf_r.environment" },
  { name: "version", sql: "__lf_r.version" },
  { name: "userId", sql: "__lf_r.user_id" },
  { name: "sessionId", sql: "__lf_r.session_id" },
  { name: "level", sql: "__lf_r.level" },
  { name: "statusMessage", sql: "__lf_r.status_message" },
  { name: "promptName", sql: "__lf_r.prompt_name" },
  { name: "promptId", sql: "__lf_r.prompt_id" },
  { name: "promptVersion", sql: "__lf_r.prompt_version" },
  { name: "modelId", sql: "__lf_r.model_id" },
  { name: "providedModelName", sql: "__lf_r.provided_model_name" },
  { name: "modelParameters", sql: "__lf_r.model_parameters" },
  { name: "usageDetails", sql: "__lf_r.usage_details", jsonTextInCsv: true },
  { name: "costDetails", sql: "__lf_r.cost_details", jsonTextInCsv: true },
  { name: "totalCost", sql: "__lf_r.total_cost" },
  { name: "input", sql: "__lf_r.input" },
  { name: "output", sql: "__lf_r.output" },
  {
    name: "metadata",
    sql: mapWithFirstValuePerKey("__lf_r.metadata"),
    jsonTextInCsv: true,
  },
  { name: "latencyMs", sql: "__lf_r.latency" },
  { name: "timeToFirstTokenMs", sql: "__lf_r.time_to_first_token" },
  { name: "tags", sql: "__lf_r.tags", jsonTextInCsv: true },
  { name: "release", sql: "__lf_r.release" },
  { name: "parentObservationId", sql: "__lf_r.parent_observation_id" },
];

/** The JS path's `comments` column, left out here; a score of that name takes its slot. */
const COMMENTS_COLUMN_NAME = "comments";

/**
 * `map` with one entry per key, the earliest ingested, matching the JS
 * path's `JSON.parse` over the reversed `metadataMap`.
 */
function mapWithFirstValuePerKey(map: string): string {
  const keys = `arrayReverse(mapKeys(${map}))`;
  const firstOfKey = `arrayEnumerateUniq(${keys})`;
  return `mapFromArrays(arrayFilter((k, u) -> u = 1, ${keys}, ${firstOfKey}), arrayFilter((v, u) -> u = 1, arrayReverse(mapValues(${map})), ${firstOfKey}))`;
}

/**
 * The row's scores by name, like `prepareScoresForOutput`: per name, the
 * numeric and boolean values when the row has any, else the categorical and
 * text values, merging observation- and trace-level scores. JSON keeps the
 * arrays as a Variant; CSV writes them as JSON text.
 */
function scoreMapColumnsSql(fileFormat: BatchExportFileFormat): string {
  const encode = (array: string) =>
    FILE_FORMATS[fileFormat].nestedAsJsonText
      ? `toJSONString(${array})`
      : `CAST(${array} AS ${SCORE_VARIANT_TYPE})`;
  const numeric = "arrayConcat(scores_avg, trace_scores_avg)";
  const categorical =
    "arrayConcat(score_categories_tuples, trace_score_categories_tuples)";
  return `mapFromArrays(
      __score_names,
      arrayMap(
        n -> if(
          has(__numeric_score_names, n),
          ${encode(`arrayMap(s -> s.2, arrayFilter(s -> s.1 = n, ${numeric}))`)},
          ${encode(`arrayMap(s -> assumeNotNull(s.2), arrayFilter(s -> s.1 = n, ${categorical}))`)}
        ),
        __score_names
      )
    ) AS __scores,
    arrayMap(s -> s.1, ${numeric}) AS __numeric_score_names,
    arrayDistinct(arrayConcat(__numeric_score_names, arrayMap(s -> s.1, ${categorical}))) AS __score_names`;
}

/**
 * Wraps the events batch export read (`buildEventsBlobExportStreamQuery`) so
 * ClickHouse writes the export file with the columns, column order and value
 * encoding of the JS pipeline (`getEventsStream` → stream transform), except:
 *
 * - no `comments` column (comments live in Postgres);
 * - a metadata key held twice is written once, but its position in the
 *   object can differ;
 * - `\uXXXX` escapes inside strings stay as written (the JS path decodes them);
 * - CSV quotes strings only, not numbers, and writes a header for zero rows;
 * - the order of values inside one score array may differ (it is unordered
 *   in both paths);
 * - a score name that is empty, holds a NUL byte or equals one of the
 *   query's relation names ({@link EVENTS_BATCH_EXPORT_RELATION_NAMES})
 *   gets no column.
 *
 * Each of `scoreNames` becomes a column after the fixed ones; a score named
 * like a fixed column replaces that column's value at its position, as the
 * JS spread does.
 */
export function buildEventsBatchExportFormattedQuery({
  query,
  params,
  scoreNames,
  fileFormat,
}: {
  query: string;
  params: Record<string, unknown>;
  scoreNames: string[];
  fileFormat: BatchExportFileFormat;
}): {
  /** The SQL without a `FORMAT` clause; pass `format` separately. */
  query: string;
  params: Record<string, unknown>;
  format: "CSVWithNames" | "JSONEachRow";
  clickhouseSettings: ClickHouseSettings;
} {
  const columns = [...FIXED_COLUMNS];
  const scoreParams: Record<string, string> = {};

  // A Set keeps the first position of a duplicated name, like object keys.
  // `quoteClickhouseIdentifier` rejects empty names and NUL bytes.
  const columnScoreNames = [...new Set(scoreNames)].filter(
    (name) =>
      name.length > 0 &&
      !name.includes("\0") &&
      !EVENTS_BATCH_EXPORT_RELATION_NAMES.has(name),
  );
  columnScoreNames.forEach((scoreName, index) => {
    const paramName = `${SCORE_NAME_PARAM_PREFIX}${index}`;
    scoreParams[paramName] = scoreName;
    // An absent score is null in JSON and `""` in CSV.
    const column = {
      name: scoreName,
      sql: `__lf_r.__scores[{${paramName}: String}]`,
    };
    const existing = columns.findIndex((c) => c.name === scoreName);
    if (existing >= 0) columns[existing] = column;
    else if (scoreName === COMMENTS_COLUMN_NAME)
      columns.splice(FIXED_COLUMNS.length, 0, column);
    else columns.push(column);
  });

  const { format, settings, nestedAsJsonText } = FILE_FORMATS[fileFormat];
  const projection = columns
    .map((column) => {
      const sql =
        nestedAsJsonText && column.jsonTextInCsv
          ? `toJSONString(${column.sql})`
          : column.sql;
      return `${sql} AS ${quoteClickhouseIdentifier(column.name, "export column")}`;
    })
    .join(",\n  ");

  // The middle select builds the score map once per row, so each score column
  // is a small lookup. Columns are read as `__lf_r.<column>` because an output
  // alias, which a score name controls, would shadow an unqualified column.
  const formattedQuery = `SELECT
  ${projection}
FROM (
  SELECT
    *,
    ${scoreMapColumnsSql(fileFormat)}
  FROM (
${query}
  ) AS __lf_export_rows
) AS __lf_r`;

  return {
    query: formattedQuery,
    params: { ...params, ...scoreParams },
    format,
    // Pins the JS transforms' encoding: unquoted 64-bit integers and
    // decimals, unescaped `/` and simple dates, plus the format's own
    // settings. Small blocks bound the memory of formatting wide rows.
    clickhouseSettings: {
      max_block_size: "4096",
      output_format_json_quote_64bit_integers: 0,
      output_format_json_quote_decimals: 0,
      output_format_json_escape_forward_slashes: 0,
      // Invalid UTF-8 becomes U+FFFD, as the JS path's decode does.
      output_format_json_validate_utf8: 1,
      date_time_output_format: "simple",
      ...settings,
    },
  };
}
