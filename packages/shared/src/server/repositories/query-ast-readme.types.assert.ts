/**
 * The ```ts recipes of the query-AST README, one `// #region <name>` each.
 * `tsc` checks that they compile; `query-ast-readme.unit.test.ts` checks that each
 * README block, after its `<!-- region: <name> -->` marker, is its region
 * verbatim. A recipe's free variables (`db`, `from`, `input`, …) are the
 * parameters of the function around its region. Never called at runtime.
 */

// #region new-read
import { type TimeWindow } from "../../query-ast/timeWindow";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import { column, literal, within } from "../query-ast/extensions";
import { parseClickhouseUTCDateTimeFormat } from "./clickhouse";

export const getLatestObservationsForTrace = async (props: {
  projectId: string;
  traceId: string;
  window: TimeWindow;
}) => {
  const query = getClickhouseKysely()
    .selectFrom("events as e")
    .select(["e.span_id as id", "e.name as name", "e.start_time as startTime"])
    .where("e.trace_id", "=", props.traceId)
    .$call(within(column("e.start_time"), props.window))
    .orderBy("e.start_time", "desc")
    .limit(literal(10));

  const rows = await queryClickhouseAst(query, {
    projectId: props.projectId,
    tags: { route: "traces.getLatestObservationsForTrace" },
    preferredClickhouseService: "EventsReadOnly",
  });

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    startTime: parseClickhouseUTCDateTimeFormat(row.startTime),
  }));
};
// #endregion

import { type Kysely } from "kysely";

import {
  fromFilterState,
  type FilterStateWithSearch,
} from "../../query-ast/filterStateCodec";
import {
  aliasRef,
  arrayJoin,
  arraySize,
  count,
  cube,
  grouping,
  groupingSets,
  interval,
  limitBy,
  mapKeys,
  mapValues,
  rollup,
  toStartOfInterval,
  tupleArrayField,
  typedValue,
  dedup,
  withFill,
  withoutDedup,
} from "../query-ast/extensions";
import { type ClickHouseDatabase } from "../query-ast/schema";
import { type Equal } from "../query-ast/types.assert";
import { orderedFieldKeys } from "./events-field-sets";
import { lowerEventsPredicate, lowerEventsSearch } from "./events-predicate";
import { eventsMetadataValue, eventsRowFieldSelects } from "./events-selects";

/** The filter-state recipe's rows are typed from its keyed select list, not `never`. */
export function recipeRowTypeAssertions(): void {
  const _filterStateKeys: Equal<
    keyof Awaited<ReturnType<typeof filterStateRecipe>>[number],
    "id" | "trace_id" | "start_time"
  > = true;
}

export function arrayJoinRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region array-join
  db.selectFrom("observations")
    .$call(withoutDedup(["observations"], "example: reads every row version"))
    .select("environment")
    .$call(
      arrayJoin((eb) => ({
        cost_key: mapKeys(eb.ref("cost_details")),
        cost: mapValues(eb.ref("cost_details")),
      })),
    );
  // … array join mapKeys(cost_details) as cost_key, mapValues(cost_details) as cost
  // #endregion
}

export function limitByRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region limit-by
  db.selectFrom("events")
    .select(["span_id", "project_id"])
    .orderBy("event_ts", "desc")
    .$call(
      limitBy({
        count: 1,
        columns: (eb) => [eb.ref("span_id"), eb.ref("project_id")],
      }),
    );
  // … order by event_ts desc limit 1 by span_id, project_id
  // #endregion
}

export function finalRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region final
  db.selectFrom("scores as s")
    .select("s.id")
    .$call(dedup(["scores"], "final"));
  // … from scores as s final
  // #endregion
}

export function latestRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region latest
  db.selectFrom("scores as s")
    .select("s.id")
    .where("s.value", ">", 0.5)
    .$call(dedup(["scores"], "latest"));
  // … from (select s.id, s.environment, …  -- every scores column in schema.ts
  //         from scores as s
  //         where (toDate(s.timestamp), s.name, s.id) in (
  //           select distinct toDate(s.timestamp) as key_1, s.name, s.id
  //           from scores as s where s.value > {p2:Float64})
  //         order by s.event_ts desc
  //         limit 1 by toDate(s.timestamp), s.name, s.id) as s
  //   where s.value > {p2:Float64}
  // #endregion
}

export function withoutDedupRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region without-dedup
  db.selectFrom("scores")
    .select("environment")
    .distinct()
    .$call(
      withoutDedup(
        ["scores"],
        "distinct environments: an old row version adds at most an environment the project once used",
      ),
    );
  // … from scores, no FINAL: the reason is for the reader, nothing is emitted
  // #endregion
}

export function metadataValueRecipe(
  db: Kysely<ClickHouseDatabase>,
  input: { metadataKey: string },
): void {
  // #region metadata-value
  const filterKey: string = input.metadataKey; // caller-supplied, so bound
  db.selectFrom("events as e")
    .select("e.span_id")
    .where((eb) => eb(eventsMetadataValue(eb, filterKey), "=", "x"));
  // select e.span_id from events_core as e where … and mapfromarrays(arrayreverse(e.metadata_names), arrayreverse(e.metadata_values))[{p:String}] = {p:String}
  // #endregion
}

export function bucketAndFillRecipe(
  db: Kysely<ClickHouseDatabase>,
  from: Date,
  to: Date,
): void {
  // #region bucket-and-fill
  const step = interval(5, "minute");
  db.selectFrom("events as e")
    .select((eb) => [
      toStartOfInterval(eb.ref("e.start_time"), step).as("bucket"),
    ])
    .groupBy(aliasRef("bucket"))
    .orderBy("bucket")
    .$call(
      withFill({
        from: toStartOfInterval(from, step),
        to: toStartOfInterval(to, step),
        step,
      }),
    );
  // … order by bucket with fill from toStartOfInterval({p:DateTime64(3)}, toIntervalMinute(5)) to … step toIntervalMinute(5)
  // #endregion
}

export function groupingSetsRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region grouping-sets
  db.selectFrom("traces as t")
    .$call(withoutDedup(["traces"], "example: reads every row version"))
    .select((eb) => [
      "t.id",
      "t.environment",
      grouping(eb.ref("t.environment")).as("is_total"),
      count().as("n"),
    ])
    .groupBy((eb) => [
      groupingSets([
        [eb.ref("t.id"), eb.ref("t.environment")],
        [eb.ref("t.id")],
      ]),
    ]);
  // … group by grouping sets ((t.id, t.environment), (t.id))
  // #endregion
}

export function rollupCubeRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region rollup-cube
  db.selectFrom("traces as t")
    .$call(withoutDedup(["traces"], "example: reads every row version"))
    .select(["t.id", "t.environment", count().as("n")])
    .groupBy((eb) => [rollup([eb.ref("t.id"), eb.ref("t.environment")])]);
  // … group by rollup(t.id, t.environment): sets (t.id, t.environment), (t.id), ()
  db.selectFrom("traces as t")
    .$call(withoutDedup(["traces"], "example: reads every row version"))
    .select(["t.id", "t.environment", count().as("n")])
    .groupBy((eb) => [cube([eb.ref("t.id"), eb.ref("t.environment")])]);
  // … group by cube(t.id, t.environment): adds (t.environment)
  // #endregion
}

export function tupleArrayFieldRecipe(db: Kysely<ClickHouseDatabase>): void {
  // #region tuple-array-field
  db.selectFrom("events as e").select((eb) => [
    tupleArrayField(eb.ref("e.skills_available"), "skillName").as("names"),
  ]);
  // select e.skills_available.skillName as names from events_core as e …
  // #endregion
}

export function arraySizeRecipe(
  db: Kysely<ClickHouseDatabase>,
  dims: number,
): void {
  // #region array-size
  db.selectFrom("topic_facet_summaries as s")
    .$call(
      withoutDedup(
        ["topic_facet_summaries"],
        "example: reads every row version",
      ),
    )
    .select("s.trace_id")
    .where((eb) =>
      eb(
        arraySize(eb.ref("s.embedding")),
        "=",
        typedValue<number>(dims, "UInt32"),
      ),
    );
  // … where s.project_id = {p1:String} and s.embedding.size0 = {p2:UInt32}
  // #endregion
}

export async function filterStateRecipe(
  { filter, searchQuery, searchType }: FilterStateWithSearch,
  projectId: string,
) {
  // #region filter-state
  const { predicate, search } = fromFilterState({
    filter,
    searchQuery,
    searchType,
  });
  const query = getClickhouseKysely()
    .selectFrom("events as e")
    .select((eb) =>
      eventsRowFieldSelects(orderedFieldKeys(["id", "traceId", "startTime"]))(
        eb,
      ),
    )
    .where((eb) => lowerEventsPredicate(eb, predicate))
    .$if(search !== undefined, (qb) =>
      qb.where((eb) => lowerEventsSearch(eb, search!)),
    );
  const rows = await queryClickhouseAst(query, {
    projectId,
    preferredClickhouseService: "EventsReadOnly",
  });
  // #endregion
  return rows;
}
