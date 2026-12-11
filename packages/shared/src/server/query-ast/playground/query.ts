// Query playground. Edit `query`, then run `./run.sh` in this folder:
// out/query.sql gets the compiled SQL, out/rows.json the rows ClickHouse
// returns (the wire format, before any repository-side conversion).
// Hover `Row` to see the row type the builder derives.
import { sql } from "kysely";

import { getClickhouseKysely } from "../dialect";
import {
  aliasRef,
  arrayJoin,
  countIf,
  interval,
  limitBy,
  literal,
  metadataValue,
  toStartOfInterval,
} from "../extensions";
import type { WireRow } from "../wireRow";

/** The project `pnpm run seed` fills locally. */
export const PROJECT_ID = "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a";

export const query = getClickhouseKysely()
  .selectFrom("events as e")
  .select((eb) => [
    "e.name as name",
    eb.fn.countAll<number>().as("observations"),
    countIf(eb("e.level", "=", "ERROR")).as("errors"),
  ])
  .groupBy("e.name")
  .orderBy(aliasRef("observations"), "desc")
  .limit(literal(10));

export type Row = WireRow<typeof query>;

// Helpers you will likely want next, kept imported so they autocomplete:
//   arrayJoin, limitBy               → .$call(arrayJoin(...)) / .$call(limitBy(...))
//   metadataValue(eb.ref("e.metadata_names"), eb.ref("e.metadata_values"), "key")
//   toStartOfInterval(eb.ref("e.start_time"), interval(1, "hour"))
//   sql`...`                          → only as a column ref or ORDER BY direction
export const helpers = {
  arrayJoin,
  limitBy,
  metadataValue,
  toStartOfInterval,
  interval,
  sql,
};
