import type { ClickHouseSettings } from "@clickhouse/client";
import type {
  AliasableExpression,
  Expression,
  ExpressionBuilder,
  InferResult,
  SqlBool,
} from "kysely";
import { BatchExportFileFormat } from "../../../features/batchExport/types";
import {
  CSV_FORMULA_TRIGGER_PREFIXES,
  neutralizeCsvFormula,
} from "../../../utils/csv";
import { getClickhouseKysely } from "../../query-ast/dialect";
import {
  aliasRef,
  arrayConcat,
  arrayDistinct,
  arrayEnumerateUniq,
  arrayFilter,
  arrayMap,
  arrayReverse,
  assumeNotNull,
  cast,
  concat,
  has,
  ifElse,
  ifNull,
  leftUTF8,
  literal,
  mapFromArrays,
  mapKeys,
  mapValue,
  mapValues,
  nullIfEmpty,
  toJSONString,
  tupleElement,
  typedValue,
} from "../../query-ast/extensions";
import {
  compileEventsBlobExport,
  planEventsBlobExportRows,
  type EventsBlobExportRows,
  type EventsStreamQueryInput,
} from "./events-stream-query";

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
 * The export rows with the score map: what the outer select reads as
 * `__lf_r`. One relation, so its columns are read unqualified.
 */
const scoredRowsQuery = (
  rows: EventsBlobExportRows,
  fileFormat: BatchExportFileFormat,
) =>
  getClickhouseKysely()
    .selectFrom(rows.as("__lf_export_rows"))
    .selectAll()
    .select((eb) => scoreMapSelects(eb, fileFormat));

/** One row of {@link scoredRowsQuery}. */
type ScoredExportRow = InferResult<ReturnType<typeof scoredRowsQuery>>[number];

/** The outer select's builder, reading {@link ScoredExportRow} as `__lf_r`. */
type ExportRowBuilder = ExpressionBuilder<
  { __lf_r: ScoredExportRow },
  "__lf_r"
>;

/** One output column: its file name, its value, and whether CSV writes it as JSON text. */
type OutputColumn = {
  name: string;
  value: (
    eb: ExportRowBuilder,
    fileFormat: BatchExportFileFormat,
  ) => AliasableExpression<unknown>;
  jsonTextInCsv?: boolean;
};

const CSV_FORMULA_TRIGGERS = typedValue<string[]>(
  [...CSV_FORMULA_TRIGGER_PREFIXES],
  "Array(String)",
);

const csvStringColumn = (
  name: string,
  select: (
    eb: ExportRowBuilder,
  ) => AliasableExpression<string | null> | AliasableExpression<string>,
): OutputColumn => ({
  name,
  value: (eb, fileFormat) => {
    const expr = select(eb);
    if (fileFormat !== BatchExportFileFormat.CSV) return expr;
    return ifElse(
      has(CSV_FORMULA_TRIGGERS, leftUTF8(ifNull(expr, literal("")), 1)),
      concat(literal("'"), expr),
      expr,
    );
  },
});

/**
 * The fixed columns of an events export file, in the order of
 * `processEventRow` (worker `event-stream.ts`). CSV writes maps and arrays as
 * JSON text, like the JS CSV transform, and neutralizes leading spreadsheet
 * formula triggers in string cells.
 */
const FIXED_COLUMNS: OutputColumn[] = [
  csvStringColumn("id", (eb) => eb.ref("__lf_r.id")),
  csvStringColumn("traceId", (eb) => eb.ref("__lf_r.trace_id")),
  // `normalizeEventsTraceName`: an empty trace name exports as null.
  csvStringColumn("traceName", (eb) =>
    nullIfEmpty(eb.ref("__lf_r.trace_name")),
  ),
  csvStringColumn("type", (eb) => eb.ref("__lf_r.type")),
  csvStringColumn("name", (eb) => eb.ref("__lf_r.name")),
  { name: "startTime", value: (eb) => eb.ref("__lf_r.start_time") },
  { name: "endTime", value: (eb) => eb.ref("__lf_r.end_time") },
  {
    name: "completionStartTime",
    value: (eb) => eb.ref("__lf_r.completion_start_time"),
  },
  csvStringColumn("environment", (eb) => eb.ref("__lf_r.environment")),
  csvStringColumn("version", (eb) => eb.ref("__lf_r.version")),
  csvStringColumn("userId", (eb) => eb.ref("__lf_r.user_id")),
  csvStringColumn("sessionId", (eb) => eb.ref("__lf_r.session_id")),
  csvStringColumn("level", (eb) => eb.ref("__lf_r.level")),
  csvStringColumn("statusMessage", (eb) => eb.ref("__lf_r.status_message")),
  csvStringColumn("promptName", (eb) => eb.ref("__lf_r.prompt_name")),
  csvStringColumn("promptId", (eb) => eb.ref("__lf_r.prompt_id")),
  { name: "promptVersion", value: (eb) => eb.ref("__lf_r.prompt_version") },
  csvStringColumn("modelId", (eb) => eb.ref("__lf_r.model_id")),
  csvStringColumn("providedModelName", (eb) =>
    eb.ref("__lf_r.provided_model_name"),
  ),
  csvStringColumn("modelParameters", (eb) => eb.ref("__lf_r.model_parameters")),
  {
    name: "usageDetails",
    value: (eb) => eb.ref("__lf_r.usage_details"),
    jsonTextInCsv: true,
  },
  {
    name: "costDetails",
    value: (eb) => eb.ref("__lf_r.cost_details"),
    jsonTextInCsv: true,
  },
  { name: "totalCost", value: (eb) => eb.ref("__lf_r.total_cost") },
  csvStringColumn("input", (eb) => eb.ref("__lf_r.input")),
  csvStringColumn("output", (eb) => eb.ref("__lf_r.output")),
  {
    name: "metadata",
    value: (eb) => metadataWithFirstValuePerKey(eb),
    jsonTextInCsv: true,
  },
  { name: "latencyMs", value: (eb) => eb.ref("__lf_r.latency") },
  {
    name: "timeToFirstTokenMs",
    value: (eb) => eb.ref("__lf_r.time_to_first_token"),
  },
  { name: "tags", value: (eb) => eb.ref("__lf_r.tags"), jsonTextInCsv: true },
  csvStringColumn("release", (eb) => eb.ref("__lf_r.release")),
  csvStringColumn("parentObservationId", (eb) =>
    eb.ref("__lf_r.parent_observation_id"),
  ),
];

/** The JS path's `comments` column, left out here; a score of that name takes its slot. */
const COMMENTS_COLUMN_NAME = "comments";

/**
 * The row's metadata with one entry per key, the earliest ingested, matching
 * the JS path's `JSON.parse` over the reversed `metadataMap`:
 *
 *     mapFromArrays(
 *       arrayFilter((k, u) -> u = 1, keys, arrayEnumerateUniq(keys)),
 *       arrayFilter((v, u) -> u = 1, arrayReverse(mapValues(m)), arrayEnumerateUniq(keys)))
 *
 * where `keys` is `arrayReverse(mapKeys(m))`.
 */
function metadataWithFirstValuePerKey(eb: ExportRowBuilder) {
  const keys = () => arrayReverse(mapKeys(eb.ref("__lf_r.metadata")));
  const isFirstOfKey = (_: unknown, occurrence: Expression<number>) =>
    eb(occurrence, "=", literal(1));
  return mapFromArrays(
    arrayFilter(isFirstOfKey, [keys(), arrayEnumerateUniq(keys())], {
      params: ["k", "u"],
    }),
    arrayFilter(
      isFirstOfKey,
      [
        arrayReverse(mapValues(eb.ref("__lf_r.metadata"))),
        arrayEnumerateUniq(keys()),
      ],
      { params: ["v", "u"] },
    ),
  );
}

/**
 * The row's scores by name, like `prepareScoresForOutput`: per name, the
 * numeric and boolean values when the row has any, else the categorical and
 * text values, merging observation- and trace-level scores. JSON keeps the
 * arrays as a Variant; CSV writes them as JSON text.
 *
 *     mapFromArrays(__score_names, arrayMap(n -> if(
 *         has(__numeric_score_names, n),
 *         encode(arrayMap(s -> s.2, arrayFilter(s -> s.1 = n, numeric))),
 *         encode(arrayMap(s -> assumeNotNull(s.2), arrayFilter(s -> s.1 = n, categorical)))),
 *       __score_names)) AS __scores,
 *     arrayMap(s -> s.1, numeric) AS __numeric_score_names,
 *     arrayDistinct(arrayConcat(__numeric_score_names, arrayMap(s -> s.1, categorical))) AS __score_names
 *
 * `__scores` reads the two aliases defined after it, which ClickHouse
 * resolves in any order.
 */
function scoreMapSelects(
  eb: ExpressionBuilder<
    { __lf_export_rows: InferResult<EventsBlobExportRows>[number] },
    "__lf_export_rows"
  >,
  fileFormat: BatchExportFileFormat,
) {
  const encode = (array: Expression<unknown[]>) =>
    FILE_FORMATS[fileFormat].nestedAsJsonText
      ? toJSONString(array)
      : cast(array, SCORE_VARIANT_TYPE);
  // Left-joined arrays are `[]` without a match, never NULL.
  const numeric = () =>
    arrayConcat(
      eb.ref("scores_avg").$notNull(),
      eb.ref("trace_scores_avg").$notNull(),
    );
  const categorical = () =>
    arrayConcat(
      eb.ref("score_categories_tuples").$notNull(),
      eb.ref("trace_score_categories_tuples").$notNull(),
    );
  const scoreNames = () => aliasRef<string[]>("__score_names");
  const numericScoreNames = () => aliasRef<string[]>("__numeric_score_names");
  const nameOf = (score: Expression<unknown>) =>
    tupleElement<string>(score, "1");
  const named =
    (name: Expression<string>) =>
    (score: Expression<unknown>): Expression<SqlBool> =>
      eb(nameOf(score), "=", name);

  return [
    mapFromArrays(
      scoreNames(),
      arrayMap(
        (name) =>
          ifElse(
            has(numericScoreNames(), name),
            encode(
              arrayMap(
                (score) => tupleElement<number>(score, "2"),
                [arrayFilter(named(name), [numeric()], { params: ["s"] })],
                { params: ["s"] },
              ),
            ),
            encode(
              arrayMap(
                (score) =>
                  assumeNotNull(tupleElement<string | null>(score, "2")),
                [arrayFilter(named(name), [categorical()], { params: ["s"] })],
                { params: ["s"] },
              ),
            ),
          ),
        [scoreNames()],
        { params: ["n"] },
      ),
    ).as("__scores"),
    arrayMap(nameOf, [numeric()], { params: ["s"] }).as(
      "__numeric_score_names",
    ),
    arrayDistinct(
      arrayConcat(
        numericScoreNames(),
        arrayMap(nameOf, [categorical()], { params: ["s"] }),
      ),
    ).as("__score_names"),
  ];
}

/**
 * The output columns: the fixed ones, then one per score name. A score named
 * like a fixed column replaces that column's value at its position, as the JS
 * spread does; `comments` goes right after the fixed columns. The first of a
 * duplicated name keeps its position, like object keys; an empty name, one
 * with a NUL byte or one equal to a relation name gets no column.
 */
function outputColumns(scoreNames: string[]): OutputColumn[] {
  const columns = [...FIXED_COLUMNS];
  const columnScoreNames = [...new Set(scoreNames)].filter(
    (name) =>
      name.length > 0 &&
      !name.includes("\0") &&
      !EVENTS_BATCH_EXPORT_RELATION_NAMES.has(name),
  );
  for (const scoreName of columnScoreNames) {
    // An absent score is null in JSON and `""` in CSV.
    const column: OutputColumn = {
      name: scoreName,
      value: (eb) => mapValue(eb.ref("__lf_r.__scores"), scoreName),
    };
    const existing = columns.findIndex((c) => c.name === scoreName);
    if (existing >= 0) columns[existing] = column;
    else if (scoreName === COMMENTS_COLUMN_NAME)
      columns.splice(FIXED_COLUMNS.length, 0, column);
    else columns.push(column);
  }
  return columns;
}

/**
 * The events batch export read (`buildEventsBlobExportStreamQuery`) wrapped
 * so ClickHouse writes the export file with the columns, column order and
 * value encoding of the JS pipeline (`getEventsStream` → stream transform),
 * except:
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
 * Each of `scoreNames` becomes a column after the fixed ones (see
 * `outputColumns`). The score names are the file's column names, so this is
 * the one compile that passes `quotedOutputAliases`.
 *
 * Throws as `buildEventsBlobExportStreamQuery` does.
 */
export function buildEventsBatchExportFormattedQuery({
  scoreNames,
  fileFormat,
  ...input
}: EventsStreamQueryInput & {
  scoreNames: string[];
  fileFormat: BatchExportFileFormat;
}): {
  /** The SQL without a `FORMAT` clause; pass `format` separately. */
  query: string;
  params: Record<string, unknown>;
  format: "CSVWithNames" | "JSONEachRow";
  clickhouseSettings: ClickHouseSettings;
} {
  const { format, settings, nestedAsJsonText } = FILE_FORMATS[fileFormat];
  const { rows } = planEventsBlobExportRows(input);
  // The middle select builds the score map once per row, so each score column
  // is a small lookup. Columns are read as `__lf_r.<column>` because an output
  // alias, which a score name controls, would shadow an unqualified column.
  const query = getClickhouseKysely()
    .selectFrom(scoredRowsQuery(rows, fileFormat).as("__lf_r"))
    .select((eb) =>
      outputColumns(scoreNames).map(({ name, value, jsonTextInCsv }) => {
        const alias =
          fileFormat === BatchExportFileFormat.CSV
            ? neutralizeCsvFormula(name)
            : name;
        const expr = value(eb, fileFormat);
        return (
          nestedAsJsonText && jsonTextInCsv ? toJSONString(expr) : expr
        ).as(alias);
      }),
    );
  const { sql, params } = compileEventsBlobExport(query, input.projectId, {
    quotedOutputAliases: true,
  });

  return {
    query: sql,
    params,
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
