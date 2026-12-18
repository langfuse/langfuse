import { InvalidRequestError } from "../../errors/InvalidRequestError";
import type {
  sessionTranscriptFilterDefinition,
  traceTranscriptFilterDefinition,
} from "../../features/evals/traceTranscriptFilters";
import { conditionFromFilter } from "../../query-ast/filterStateCodec";
import type { FilterState } from "../../types";
import { getClickhouseKysely } from "../query-ast/dialect";
import { excludeInternalEvalEnvironments } from "../topics/clickhouse";
import {
  lowerEventsFieldCondition,
  lowerEventsPredicate,
} from "./events-predicate";
import { scopedToEvents } from "./events-selects";

type TranscriptFilterDefinition =
  | typeof traceTranscriptFilterDefinition
  | typeof sessionTranscriptFilterDefinition;

/** Match the stored trace name, never the events table's root-name fallback. */
const matchesRule = scopedToEvents(
  (eb, filter: FilterState, definition: TranscriptFilterDefinition) =>
    eb.and(
      filter.flatMap((item) => {
        const field = definition.columns.find(
          (column) =>
            column.id === item.column ||
            column.name === item.column ||
            column.aliases?.includes(item.column),
        );
        if (!field) throw new InvalidRequestError("Unsupported filter.");
        if (field.id === "traceName") {
          return lowerEventsFieldCondition(
            eb,
            { kind: "string", value: (row) => row.ref("e.trace_name") },
            conditionFromFilter(item),
          );
        }
        const condition =
          field.id === "tags" &&
          (item.type === "stringOptions" || item.type === "arrayOptions")
            ? conditionFromFilter({
                ...item,
                column: "traceTags",
                type: "arrayOptions",
              })
            : conditionFromFilter({ ...item, column: field.id });
        return [lowerEventsPredicate(eb, condition)];
      }),
    ),
);

/**
 * Events in `[from, to)` outside internal eval environments that each meet
 * every filter condition on their own, as rule dispatch matches them, with
 * columns resolved through `filterDefinition`. Callers add their own
 * conditions, grouping and selection.
 */
export function eventsMatchingFilterQuery({
  from,
  to,
  filter,
  filterDefinition,
}: {
  from: Date;
  to: Date;
  filter: FilterState;
  filterDefinition: TranscriptFilterDefinition;
}) {
  return getClickhouseKysely()
    .selectFrom("events as e")
    .where("e.start_time", ">=", from)
    .where("e.start_time", "<", to)
    .$call(excludeInternalEvalEnvironments((eb) => eb.ref("e.environment")))
    .$if(filter.length > 0, (qb) =>
      qb.where((eb) => matchesRule(eb, filter, filterDefinition)),
    );
}
