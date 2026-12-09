import type { Expression } from "kysely";
import { getClickhouseKysely } from "./dialect";
import { limitBy } from "./extensions";
import {
  EVENTS_LOGICAL_SPAN_STRATEGY,
  TABLE_COLUMN_TYPES,
  type EventsRow,
} from "./schema";

/** Latest logical spans among the revisions inside a native project/date window. */
export function latestEventsInPeriod(
  from: Expression<Date>,
  to: Expression<Date>,
) {
  const strategy = EVENTS_LOGICAL_SPAN_STRATEGY;
  return getClickhouseKysely()
    .selectFrom("events as agent_revisions")
    .select(
      (
        Object.keys(TABLE_COLUMN_TYPES.events_full) as Array<keyof EventsRow>
      ).map((column) => `agent_revisions.${column}` as const),
    )
    .where("agent_revisions.start_time", ">=", from)
    .where("agent_revisions.start_time", "<=", to)
    .orderBy(`agent_revisions.${strategy.version}`, "desc")
    .$call(
      limitBy({
        count: 1,
        columns: (eb) =>
          strategy.key.map((column) => eb.ref(`agent_revisions.${column}`)),
      }),
    );
}
