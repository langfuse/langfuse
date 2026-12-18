import { type InferResult } from "kysely";

import {
  type InclusiveTimeWindow,
  type TimeWindow,
} from "../../query-ast/timeWindow";
import { type TopicAssignment, type TopicSummaryState } from "../../topics";

import { getClickhouseKysely } from "./dialect";
import { queryClickhouseAst } from "./exec";
import {
  arrayJoin,
  column,
  count,
  groupArray,
  limitBy,
  literal,
  mapKeys,
  mapValues,
  uniq,
  dedup,
  within,
  withoutDedup,
} from "./extensions";
import { defineView, fromView } from "./views";
import { type WireRow } from "./wireRow";

/**
 * `true` iff `A` and `B` are the same type, optional keys and `readonly`
 * included: `Equal<{ a?: string }, { a: string }>` is `false`.
 */
export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

/**
 * Compile-time assertions that the typed schema and virtual views enforce their
 * guarantees at the type layer. Never called at runtime; `tsc` is the test, and
 * every `@ts-expect-error` must stay a real (unused-error-free) error.
 *
 * Which layer catches what:
 * - DateTime vs Int comparison: TS types (Kysely OperandValueExpression)
 * - unknown column name: TS types
 * - view exposing only declared columns: TS types
 * - sum() over a String column: NOT caught by TS (Kysely's sum() argument
 *   is any ReferenceExpression) — caught by the query compiler (`assertNumericArguments`)
 * - column-name auto-complete: yes, from ClickHouseDatabase schema keys
 */
export function schemaTypeAssertions(): void {
  const db = getClickhouseKysely();

  db.selectFrom("events")
    .select("environment")
    // @ts-expect-error DateTime column compared to Int
    .where("start_time", "=", 123);

  db.selectFrom("events")
    .select("environment")
    .where("start_time", ">=", new Date("2026-01-01T00:00:00.000Z"));

  db.selectFrom("events").select((eb) => eb.fn.sum("total_cost").as("s"));

  // Intentionally valid at the TS layer — Kysely does not constrain sum()
  // to numeric columns. compileClickhouseQuery rejects this.
  db.selectFrom("events").select((eb) => eb.fn.sum("environment").as("s"));

  db.selectFrom("events")
    // @ts-expect-error unknown column is not in the schema
    .select("not_a_column");

  // @ts-expect-error physical events tables are reached through `events` / `events_truncated`
  db.selectFrom("events_core");
  // @ts-expect-error physical events tables are reached through `events` / `events_truncated`
  db.selectFrom("events_full as e");

  withoutDedup(["scores", "traces"], "reads every row version");
  // @ts-expect-error only a perRead table's reads choose their dedup
  withoutDedup(["events"], "events is immutable");
  // @ts-expect-error billable_events is declared none
  withoutDedup(["billable_events"], "plain MergeTree");

  const view = defineView("environments_view")<{ environment: string }>(() =>
    db.selectFrom("events").select("environment").distinct(),
  );
  fromView(view).select("environment");
  fromView(view)
    // @ts-expect-error view is a black box: inner columns are not exposed
    .select("span_id");

  // Named-tuple arrays read as arrays of objects keyed by tuple name; a typo
  // in the column type would make the row field `never` and reject these.
  const _skills = db
    .selectFrom("events")
    .select(["skills_available", "skills_resource_loaded"]);
  type SkillsRow = InferResult<typeof _skills>[number];
  const _available: SkillsRow["skills_available"] = [
    { langfuseSkillId: null, skillVersion: null, skillName: "s" },
    { langfuseSkillId: "id", skillVersion: 1, skillName: "s" },
  ];
  const _loaded: SkillsRow["skills_resource_loaded"] = [
    {
      langfuseSkillId: null,
      skillVersion: null,
      skillName: "s",
      filePath: "f",
    },
  ];
  // @ts-expect-error skills_available elements have no filePath
  type _NoFilePath = SkillsRow["skills_available"][number]["filePath"];
}

/**
 * Compile-time assertions that the Topics columns read as the Topics domain
 * types. An enum's TS union is parsed from its registry spelling, which the
 * DDL servertest holds to ClickHouse, so a value a migration adds to the
 * enum fails here until the domain union has it too. `tsc` is the test.
 */
export function topicsColumnTypeAssertions(): void {
  const db = getClickhouseKysely();

  const _summaries = db
    .selectFrom("topic_facet_summaries as s")
    .select(["s.processing_state", "s.embedding"]);
  type SummaryRow = InferResult<typeof _summaries>[number];
  const _summaryRow: Equal<
    SummaryRow,
    { processing_state: TopicSummaryState; embedding: number[] }
  > = true;

  const _assignments = db
    .selectFrom("topic_assignments as a")
    .select([
      "a.origin",
      "a.distance",
      "a.runner_up_distance",
      "a.coordinates",
      "a.unit_hash",
    ]);
  type AssignmentRow = InferResult<typeof _assignments>[number];
  const _assignmentRow: Equal<
    AssignmentRow,
    {
      origin: TopicAssignment["origin"];
      distance: number | null;
      runner_up_distance: number | null;
      coordinates: number[];
      unit_hash: number;
    }
  > = true;

  const _topics = db
    .selectFrom("topics as t")
    .select(["t.centroid", "t.representative_summaries"]);
  type TopicRow = InferResult<typeof _topics>[number];
  const _topicRow: Equal<
    TopicRow,
    {
      centroid: number[];
      representative_summaries: {
        facet_id: string;
        facet_version: number;
        trace_id: string;
        session_id: string;
      }[];
    }
  > = true;

  db.selectFrom("topic_facet_summaries as s")
    .select("s.trace_id")
    // @ts-expect-error an enum column compares to one of its value names
    .where("s.processing_state", "=", "finished");
}

/**
 * Compile-time assertions that the `$call` extension helpers infer correctly:
 * `arrayJoin` widens the output row type with each declared alias, and `limitBy`
 * / `dedup` preserve it. `tsc` is the test.
 */
export function extensionTypeAssertions(): void {
  const db = getClickhouseKysely();

  const _widened = db
    .selectFrom("observations")
    .select("environment")
    .$call(
      arrayJoin((eb) => ({
        cost_key: mapKeys(eb.ref("cost_details")),
        cost: mapValues(eb.ref("cost_details")),
      })),
    );
  type Widened = InferResult<typeof _widened>[number];
  // Each arrayJoin alias is added to the output row, so it is referenceable
  // downstream (e.g. an outer query over a CTE body) and a typo on the alias
  // name is a compile error (indexing an absent key fails). The element value
  // type is opaque — Kysely's Expression hides its type arg from inference —
  // so it surfaces as unknown.
  type _Key = Widened["cost_key"];
  type _Cost = Widened["cost"];
  // @ts-expect-error an alias the arrayJoin did not declare is absent
  type _Missing = Widened["not_joined"];

  // limitBy preserves the row type: it declares no new columns.
  const _limited = db
    .selectFrom("events")
    .select("span_id")
    .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("span_id")] }));
  type Limited = InferResult<typeof _limited>[number];
  type _Span = Limited["span_id"];
  // @ts-expect-error limitBy adds no columns
  type _NoExtra = Limited["cost_key"];

  // Helper columns are references checked against the query's tables.
  db.selectFrom("events as e")
    .select("e.span_id")
    // @ts-expect-error eb.ref resolves against this select's tables
    .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("e.span_idx")] }));
  db.selectFrom("observations")
    .select("environment")
    // @ts-expect-error eb.ref resolves against this select's tables
    .$call(arrayJoin((eb) => ({ k: mapKeys(eb.ref("cost_detailz")) })));
  db.selectFrom("observations").select((eb) =>
    // @ts-expect-error mapKeys takes a Map column, not a String column
    mapKeys(eb.ref("environment")).as("k"),
  );

  // dedup preserves the row type: it declares no new columns.
  const _final = db
    .selectFrom("scores as s")
    .select("s.id")
    .$call(dedup(["scores"], "final"));
  type FinalRow = InferResult<typeof _final>[number];
  type _Id = FinalRow["id"];
  // @ts-expect-error dedup adds no columns
  type _NoFinalExtra = FinalRow["cost_key"];

  // "latest" takes only tables that declare a latest key in `schema.ts`.
  db.selectFrom("scores").$call(dedup(["scores"], "latest"));
  db.selectFrom("topic_assignments").$call(
    // @ts-expect-error topic_assignments declares no latest key
    dedup(["topic_assignments"], "latest"),
  );
  // @ts-expect-error events is not a perRead table
  db.selectFrom("events").$call(dedup(["events"], "final"));
}

/**
 * Compile-time assertions that `WireRow` turns a builder's logical row into
 * the JSON a read returns: every `Date` a string, at any depth, the rest as
 * inferred. `tsc` is the test.
 */
export function wireRowTypeAssertions(withStartTime: boolean): void {
  const db = getClickhouseKysely();

  // Plain columns: `Nullable(DateTime64(6))` → `string | null`,
  // `Map(String, UInt64)` → numbers, a `$if` select → an optional key.
  const _columns = db
    .selectFrom("events as e")
    .select(["e.span_id as id", "e.completion_start_time", "e.usage_details"])
    .$if(withStartTime, (qb) => qb.select("e.start_time"));
  const _columnsRow: Equal<
    WireRow<typeof _columns>,
    {
      id: string;
      completion_start_time: string | null;
      usage_details: Record<string, number>;
      start_time?: string;
    }
  > = true;

  // Computed columns: dates inside aggregates and arrays turn into strings,
  // 64-bit counts stay numbers.
  const _aggregates = db
    .selectFrom("events as e")
    .select((eb) => [
      eb.fn.max("e.start_time").as("last_start"),
      groupArray(eb.ref("e.start_time")).as("starts"),
      count().as("n"),
      uniq(eb.ref("e.trace_id")).as("trace_count"),
    ]);
  const _aggregatesRow: Equal<
    WireRow<typeof _aggregates>,
    { last_start: string; starts: string[]; n: number; trace_count: number }
  > = true;
}

/**
 * `queryClickhouseAst` infers its rows from the builder it compiles, so a call
 * site cannot type them from another builder. `tsc` is the test.
 */
export async function queryClickhouseAstTypeAssertions(): Promise<void> {
  const builder = getClickhouseKysely()
    .selectFrom("events as e")
    .select(["e.span_id as id", "e.start_time"]);
  const rows = await queryClickhouseAst(builder, { projectId: "p" });
  const _rows: Equal<typeof rows, { id: string; start_time: string }[]> = true;
}

/**
 * `literal` inlines its value into the SQL text, so it takes only literal
 * types; a value typed `string`, `number` or `boolean` could be request data.
 */
export function literalTypeAssertions(
  input: string,
  amount: number,
  flag: boolean,
): void {
  const LEVELS = ["ERROR", "WARNING"] as const;
  const unit = "day" as "day" | "hour";
  literal("ERROR");
  literal(25);
  literal(true);
  literal(null);
  literal(unit);
  LEVELS.map((level) => literal(level));
  // @ts-expect-error a `string` could be request data
  literal(input);
  // @ts-expect-error a `number` could be request data
  literal(amount);
  // @ts-expect-error a `boolean` is no literal type
  literal(flag);
  // @ts-expect-error a template string widens to `string`
  literal(`${input}`);
  // @ts-expect-error a template literal type holds many values
  literal(`x${input}` as const);
  // @ts-expect-error a branded string holds many values
  literal(input as string & { __brand: "Id" });
  // @ts-expect-error an intrinsic string type holds many values
  literal(input.toUpperCase() as Uppercase<string>);
  // @ts-expect-error one open member makes the whole union open
  literal(input as "a" | `x${string}`);
}

/**
 * `within` takes only a `TimeWindow` from `timeWindowSchema`, and its column
 * only a date column of the calling query.
 */
export function timeRangeTypeAssertions(
  window: TimeWindow,
  inclusive: InclusiveTimeWindow,
  from: Date,
): void {
  const events = () =>
    getClickhouseKysely().selectFrom("events as e").select("e.span_id");
  const validRange = { from, to: new Date(from.getTime() + 1) };
  // @ts-expect-error a raw { from, to } has no TimeWindow brand
  events().$call(within(column("e.start_time"), validRange));
  // @ts-expect-error column resolves against this select's tables
  events().$call(within(column("e.start_timex"), window));
  // @ts-expect-error a String column is no date column
  events().$call(within(column("e.name"), window));
  // An inclusive window, which may be empty, can't be read with `< to`:
  // the window carries its end, and `within` takes no end option.
  events().$call(within(column("e.start_time"), inclusive));
  events().$call(
    // @ts-expect-error `within` has no end option
    within(column("e.start_time"), inclusive, { end: "exclusive" }),
  );
  events().$call(
    // @ts-expect-error relabelling the end keeps the inclusive brand
    within(column("e.start_time"), { ...inclusive, end: "exclusive" }),
  );
}
