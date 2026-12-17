import { InvalidRequestError } from "../../errors/InvalidRequestError";
import type { FilterState } from "../../types";
import { queryClickhouseAst } from "../query-ast/exec";
import { toUnixTimestamp64Milli } from "../query-ast/extensions";
import {
  isPreviewLimit,
  matchingObservations,
  previewOptions,
} from "./topic-trace-preview";

/**
 * Sessions with an observation in `[from, to)` that meets every condition of a
 * session rule on its own, as dispatch matches it, latest such observation
 * first. `timestamp` is the start time of the session's earliest such observation.
 */
export async function getSessionSamplesFromEvents({
  projectId,
  filter,
  from,
  to,
  limit,
}: {
  projectId: string;
  filter: FilterState;
  from: Date;
  to: Date;
  limit: number;
}): Promise<{ sessionId: string; timestamp: Date }[]> {
  const query = matchingObservations(
    { window: { from, to }, filter },
    "e.session_id",
  )
    .groupBy("e.session_id")
    .select((eb) => [
      "e.session_id",
      toUnixTimestamp64Milli(eb.fn.min("e.start_time")).as("firstMatchMs"),
    ])
    .orderBy((eb) => eb.fn.max("e.start_time"), "desc")
    .limit(limit);
  const rows = await queryClickhouseAst(
    query,
    previewOptions(projectId, "evals-session-samples"),
  ).catch((error: unknown) => {
    if (isPreviewLimit(error)) {
      throw new InvalidRequestError(
        "Session samples exceeded query limits. Narrow the time window or add filters.",
      );
    }
    throw error;
  });
  return rows.map((row) => ({
    sessionId: row.session_id,
    timestamp: new Date(Number(row.firstMatchMs)),
  }));
}
