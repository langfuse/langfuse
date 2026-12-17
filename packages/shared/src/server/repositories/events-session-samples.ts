import { InvalidRequestError } from "../../errors/InvalidRequestError";
import type { FilterState } from "../../types";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import { literal, toUnixTimestamp64Milli } from "../query-ast/extensions";
import { excludeInternalEvalEnvironments } from "../topics/clickhouse";
import {
  isPreviewLimit,
  matchesRule,
  previewSettings,
} from "./topic-trace-preview";

/**
 * The most recently active sessions with an observation in `[from, to)` that
 * meets every condition of a session rule on its own, as dispatch matches it.
 * `timestamp` is the start time of the session's earliest such observation.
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
  const query = getClickhouseKysely()
    .selectFrom("events as e")
    .where("e.start_time", ">=", from)
    .where("e.start_time", "<", to)
    .where("e.session_id", "!=", literal(""))
    .$call(excludeInternalEvalEnvironments((eb) => eb.ref("e.environment")))
    .$if(filter.length > 0, (qb) => qb.where((eb) => matchesRule(eb, filter)))
    .groupBy("e.session_id")
    .select((eb) => [
      "e.session_id",
      toUnixTimestamp64Milli(eb.fn.min("e.start_time")).as("firstMatchMs"),
    ])
    .orderBy((eb) => eb.fn.max("e.start_time"), "desc")
    .limit(limit);
  const rows = await queryClickhouseAst(query, {
    projectId,
    preferredClickhouseService: "EventsReadOnly",
    tags: { route: "evals-session-samples" },
    clickhouseSettings: previewSettings,
    clickhouseConfigs: {
      request_timeout: (previewSettings.max_execution_time + 15) * 1000,
    },
  }).catch((error: unknown) => {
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
