import { expressionBuilder, type ExpressionBuilder } from "kysely";

import { getClickhouseKysely } from "../query-ast/dialect";
import { ifNull, literal } from "../query-ast/extensions";
import type { ClickHouseDatabase } from "../query-ast/schema";
import type { Equal } from "../query-ast/types.assert";
import type { WireRow } from "../query-ast/wireRow";
import {
  eventsMetricsSecondsSelects,
  eventsTraceName,
  observationIdentitySelects,
  scopedToEvents,
  TRACE_AGGREGATION_FIELDS,
  traceAggregationSelects,
} from "./events-selects";

/**
 * Compile-time assertions that the shared events expressions keep their table
 * scope: they type-check only in a query that reads a full events row as `e`,
 * alone or beside joined relations. Never called at runtime; `tsc` is the test, and every
 * `@ts-expect-error` must stay a real error. knip treats `*types.assert.ts` as
 * an entry, so nothing needs to import it.
 */
export function eventsSelectsScopeTypeAssertions(): void {
  const db = getClickhouseKysely();
  const allTraceAggregates = traceAggregationSelects(TRACE_AGGREGATION_FIELDS);

  db.selectFrom("events as e").select(allTraceAggregates);
  db.selectFrom("events_truncated as e").select(allTraceAggregates);

  // Joined relations beside a full `e`: the compiler's qualify rule keeps the
  // helpers' `e.…` columns on `e`.
  db.selectFrom("events as e")
    .innerJoin("traces as t", "t.id", "e.trace_id")
    .select(allTraceAggregates);
  db.selectFrom("traces as t")
    .leftJoin("events as e", "e.trace_id", "t.id")
    // @ts-expect-error a left-joined `e`: its columns turn nullable
    .select(allTraceAggregates);
  db.with("e", (qb) => qb.selectFrom("events").selectAll())
    .selectFrom("traces as t")
    // @ts-expect-error a CTE named `e` is not read in FROM
    .select(allTraceAggregates);

  db.selectFrom("traces as t")
    // @ts-expect-error no `e` in scope
    .select(allTraceAggregates);

  db.selectFrom("events")
    // @ts-expect-error the events table is not aliased `e`
    .select(allTraceAggregates);

  db.selectFrom("traces as t")
    .selectAll()
    // @ts-expect-error no `e` in scope
    .where((eb) => eb(eventsTraceName(eb), "is not", null));

  db.selectFrom("observations as e")
    .selectAll()
    // @ts-expect-error `e` lacks events columns (`trace_name`, `is_app_root`)
    .where((eb) => eb(eventsTraceName(eb), "is not", null));

  db.selectFrom(
    db.selectFrom("events as x").select(["x.start_time", "x.end_time"]).as("e"),
  )
    // @ts-expect-error the subquery `e` lacks `completion_start_time`
    .select(eventsMetricsSecondsSelects);

  db.with("e", (qb) => qb.selectFrom("events").selectAll())
    // @ts-expect-error no FROM: `e` is never read
    .selectNoFrom((eb) => [eventsTraceName(eb).as("name")]);

  // A helper that composes the exports keeps the check through scopedToEvents.
  const traceNameSelect = scopedToEvents((eb) =>
    eventsTraceName(eb).as("name"),
  );
  db.selectFrom("events as e").select(traceNameSelect);
  db.selectFrom("events as e")
    .innerJoin("traces as t", "t.id", "e.trace_id")
    .select(traceNameSelect);
  db.selectFrom("observations as e")
    // @ts-expect-error `e` lacks events columns, through a composed helper
    .select(traceNameSelect);

  // Intentionally valid at the TS layer: a helper result does not carry the
  // scope of the builder it was made from, and Kysely's `select()` accepts any
  // aliased expression. Build shared expressions from the query's builder.
  const detached = expressionBuilder<
    { e: ClickHouseDatabase["events"] },
    "e"
  >();
  db.selectFrom("traces as t").select(
    ifNull(detached.ref("e.trace_name"), literal("")).as("name"),
  );

  // Intentionally valid too: an untyped detached builder is
  // `ExpressionBuilder<unknown, never>`, the instantiation Kysely uses to infer
  // the row of `.select(helper)`, which `ReadsEvents` therefore accepts.
  eventsTraceName(expressionBuilder());

  // Intentionally valid too: upcasting the query's builder to the plain events
  // builder (here, under a join) drops what the guard checks. Use
  // scopedToEvents instead of typing a parameter as `ExpressionBuilder`.
  db.selectFrom("events as e")
    .innerJoin("traces as t", "t.id", "e.trace_id")
    .select((eb) => {
      const events: ExpressionBuilder<
        { e: ClickHouseDatabase["events"] },
        "e"
      > = eb;
      return [eventsTraceName(events).as("name")];
    });
}

/**
 * Compile-time assertions that keyed select lists type a query's wire row:
 * only the picked keys, passed through a callback or directly. `tsc` is the
 * test.
 */
export function eventsSelectsWireRowTypeAssertions(): void {
  const db = getClickhouseKysely();

  const _identity = db
    .selectFrom("events as e")
    .select((eb) => observationIdentitySelects(eb));
  const _identityRow: Equal<
    WireRow<typeof _identity>,
    { id: string; trace_id: string; type: string; start_time: string }
  > = true;

  // Passed directly inside a CTE, a keyed helper types the CTE's columns, so
  // the outer select checks the names it reads.
  const traceCte = db.with("t", (qb) =>
    qb
      .selectFrom("events as e")
      .select(traceAggregationSelects(["id", "name"])),
  );
  const _cte = traceCte.selectFrom("t").select(["t.id", "t.name"]);
  const _cteRow: Equal<
    WireRow<typeof _cte>,
    { id: string; name: string | null }
  > = true;
  traceCte
    .selectFrom("t")
    // @ts-expect-error `t` has no column `does_not_exist`
    .select(["t.does_not_exist"]);

  // Aliased with a `string`, the row is `{ wireRowError }`: its message says to
  // alias with string literals.
  const alias = String("id");
  const _stringAlias = db
    .selectFrom("events as e")
    .select((eb) => eb.ref("e.span_id").as(alias));
  const _stringAliasRow: Equal<
    WireRow<typeof _stringAlias>,
    { wireRowError: "row type not inferred: alias with string literals" }
  > = true;
}
