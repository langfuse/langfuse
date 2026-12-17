import type {
  ObservationLevelType,
  ObservationType,
} from "../../domain/observations";
import { getClickhouseKysely } from "../query-ast/dialect";
import { queryClickhouseAst } from "../query-ast/exec";
import {
  limitBy,
  literal,
  literalInt,
  metadataMap,
} from "../query-ast/extensions";
import type { WireRow } from "../query-ast/wireRow";
import type { TranscriptObservation } from "../transcript/types";
import { parseMetadataCHRecordToDomain } from "../utils/metadata_conversion";
import {
  applyInputOutputRendering,
  DEFAULT_RENDERING_PROPS,
} from "../utils/rendering";
import {
  ClickHouseResourceError,
  parseClickhouseUTCDateTimeFormat,
} from "./clickhouse";
import { MAX_OBSERVATIONS_PER_SESSION } from "./events";

const MIB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Caps on reading one session for its transcript, shared by web and worker. */
export const SESSION_TRANSCRIPT_LIMITS = {
  /** `event_bytes` summed over the session's rows; trace dispatch's budget for one trace. */
  maxEventBytes: 50 * MIB,
  /** Rows tagged with the session. */
  maxObservations: MAX_OBSERVATIONS_PER_SESSION,
  /** Result bytes of the payload read, which also bounds rows whose `event_bytes` is 0. */
  maxResultBytes: 64 * MIB,
} as const;

/** Observation types whose input and output a transcript reads. */
const PAYLOAD_TYPES = ["GENERATION", "TOOL"] as const;
const PAYLOAD_TYPE_SET: ReadonlySet<string> = new Set(PAYLOAD_TYPES);

type SessionObservation = Required<TranscriptObservation>;
type SessionTrace = { id: string; name: string | null; timestamp: Date };

const structureQuery = (sessionId: string, timestamp: Date) =>
  getClickhouseKysely()
    .selectFrom("events as e")
    .select([
      "e.span_id as id",
      "e.trace_id as trace_id",
      "e.parent_span_id as parent_span_id",
      "e.is_app_root as is_app_root",
      "e.type as type",
      "e.name as name",
      "e.start_time as start_time",
      "e.end_time as end_time",
      "e.level as level",
      "e.status_message as status_message",
      "e.trace_name as trace_name",
      "e.event_bytes as event_bytes",
      "e.event_ts as event_ts",
    ])
    .where("e.session_id", "=", sessionId)
    .where("e.start_time", ">=", new Date(timestamp.getTime() - DAY_MS))
    .where("e.start_time", "<", new Date(timestamp.getTime() + DAY_MS))
    // One version per observation, as the session page counts them, and in
    // start order, so rows past the limit start after every row returned.
    .orderBy("e.start_time", "asc")
    .orderBy("e.event_ts", "desc")
    .$call(
      limitBy({
        count: 1,
        columns: (eb) => [eb.ref("e.span_id"), eb.ref("e.trace_id")],
      }),
    )
    .limit(literalInt(SESSION_TRANSCRIPT_LIMITS.maxObservations + 1));

// No ORDER BY or LIMIT BY: either makes ClickHouse buffer the whole payload.
const payloadQuery = (sessionId: string, from: Date, to: Date) =>
  getClickhouseKysely()
    .selectFrom("events as e")
    .select((eb) => [
      "e.span_id as id",
      "e.trace_id as trace_id",
      "e.event_ts as event_ts",
      "e.input as input",
      "e.output as output",
      metadataMap(eb.ref("e.metadata_names"), eb.ref("e.metadata_values")).as(
        "metadata",
      ),
    ])
    .where("e.session_id", "=", sessionId)
    .where("e.start_time", ">=", from)
    .where("e.start_time", "<", to)
    .where((eb) =>
      eb(
        "e.type",
        "in",
        PAYLOAD_TYPES.map((type) => literal(type)),
      ),
    );

type StructureRow = WireRow<ReturnType<typeof structureQuery>>;
type PayloadRow = WireRow<ReturnType<typeof payloadQuery>>;
type SessionRow = StructureRow & { startMs: number };

const observationKey = (row: { trace_id: string; id: string }) =>
  JSON.stringify([row.trace_id, row.id]);

function compareStrings(a: string, b: string) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** The row with the newest `event_ts` of each observation. */
function latestVersions<
  T extends { trace_id: string; id: string; event_ts: string },
>(rows: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const key = observationKey(row);
    const current = latest.get(key);
    if (!current || row.event_ts > current.event_ts) latest.set(key, row);
  }
  return latest;
}

/**
 * Each trace's first start and name, ordered by first start. The name is the
 * newest stored trace name, else the newest name of a root observation, as
 * the session page names its traces.
 */
function sessionTraces(rows: readonly SessionRow[]) {
  const traces = new Map<
    string,
    {
      startMs: number;
      traceName: StructureRow | null;
      rootName: StructureRow | null;
    }
  >();
  for (const row of rows) {
    const trace = traces.get(row.trace_id) ?? {
      startMs: row.startMs,
      traceName: null,
      rootName: null,
    };
    trace.startMs = Math.min(trace.startMs, row.startMs);
    if (row.trace_name && row.event_ts > (trace.traceName?.event_ts ?? ""))
      trace.traceName = row;
    if (
      row.name &&
      (row.parent_span_id === "" || row.is_app_root) &&
      row.event_ts > (trace.rootName?.event_ts ?? "")
    )
      trace.rootName = row;
    traces.set(row.trace_id, trace);
  }
  return [...traces]
    .map(([id, trace]): SessionTrace => ({
      id,
      name: trace.traceName?.trace_name ?? trace.rootName?.name ?? null,
      timestamp: new Date(trace.startMs),
    }))
    .sort(
      (a, b) =>
        a.timestamp.getTime() - b.timestamp.getTime() ||
        compareStrings(a.id, b.id),
    );
}

function toObservation(
  row: StructureRow,
  payload: PayloadRow | null,
): SessionObservation {
  return {
    id: row.id,
    traceId: row.trace_id,
    parentObservationId: row.parent_span_id || null,
    type: row.type as ObservationType,
    name: row.name,
    startTime: parseClickhouseUTCDateTimeFormat(row.start_time),
    endTime: row.end_time
      ? parseClickhouseUTCDateTimeFormat(row.end_time)
      : null,
    level: row.level as ObservationLevelType,
    statusMessage: row.status_message || null,
    input: payload
      ? applyInputOutputRendering(payload.input, DEFAULT_RENDERING_PROPS)
      : null,
    output: payload
      ? applyInputOutputRendering(payload.output, DEFAULT_RENDERING_PROPS)
      : null,
    metadata: payload ? parseMetadataCHRecordToDomain(payload.metadata) : {},
  };
}

const isResultOverflow = (error: unknown) =>
  ClickHouseResourceError.is(error) && error.errorType === "RESULT_SIZE";

const readStructure = (props: {
  projectId: string;
  sessionId: string;
  timestamp: Date;
}) =>
  queryClickhouseAst(structureQuery(props.sessionId, props.timestamp), {
    projectId: props.projectId,
    tags: { route: "sessionTranscript.structure" },
    preferredClickhouseService: "EventsReadOnly",
  });

/** Rows that start within a day of the session's first row, in start order. */
function sessionDayRows(structureRows: readonly StructureRow[]): SessionRow[] {
  const parsed = structureRows.map((row) => ({
    ...row,
    startMs: parseClickhouseUTCDateTimeFormat(row.start_time).getTime(),
  }));
  const sessionStartMs = parsed.reduce(
    (min, row) => Math.min(min, row.startMs),
    Infinity,
  );
  return (
    parsed
      .filter((row) => row.startMs < sessionStartMs + DAY_MS)
      // The `start_time` string keeps the microseconds a parsed date drops.
      .sort(
        (a, b) =>
          compareStrings(a.start_time, b.start_time) ||
          compareStrings(a.trace_id, b.trace_id) ||
          compareStrings(a.id, b.id),
      )
  );
}

const totalEventBytes = (rows: readonly SessionRow[]) =>
  rows.reduce((sum, row) => sum + row.event_bytes, 0);

/**
 * The newest payload of each generation and tool in `rows`, or `"too_large"`
 * when the result passes `maxResultBytes`.
 */
async function readPayloads(props: {
  projectId: string;
  sessionId: string;
  rows: readonly SessionRow[];
}): Promise<Map<string, PayloadRow> | "too_large"> {
  const starts = props.rows
    .filter((row) => PAYLOAD_TYPE_SET.has(row.type))
    .map((row) => row.startMs);
  if (starts.length === 0) return new Map();
  try {
    const payloadRows = await queryClickhouseAst(
      payloadQuery(
        props.sessionId,
        new Date(starts[0]),
        // One millisecond past the last start, which keeps its microseconds.
        new Date(starts[starts.length - 1] + 1),
      ),
      {
        projectId: props.projectId,
        tags: { route: "sessionTranscript.payload" },
        preferredClickhouseService: "EventsReadOnly",
        clickhouseSettings: {
          max_result_bytes: String(SESSION_TRANSCRIPT_LIMITS.maxResultBytes),
          result_overflow_mode: "throw",
          max_execution_time: 30,
          timeout_overflow_mode: "throw",
        },
      },
    );
    return latestVersions(payloadRows);
  } catch (error) {
    if (isResultOverflow(error)) return "too_large";
    throw error;
  }
}

/** A generation or tool without a payload row was deleted between the reads. */
const joinPayloads = (
  rows: readonly SessionRow[],
  payloads: ReadonlyMap<string, PayloadRow>,
) =>
  rows.flatMap((row) => {
    if (!PAYLOAD_TYPE_SET.has(row.type)) return [toObservation(row, null)];
    const payload = payloads.get(observationKey(row));
    return payload ? [toObservation(row, payload)] : [];
  });

/**
 * The observations tagged with a session, read for its transcript in two
 * steps: the structure and `event_bytes` of every row on `events_core`, then
 * input, output and metadata of the generations and tools on `events_full`.
 *
 * Reads rows that start within a day of `timestamp` and keeps those that start
 * within a day of the session's first row. A session over a cap of
 * {@link SESSION_TRANSCRIPT_LIMITS} is unavailable; the payload of a session
 * over the row or byte cap is never read. Observations come in start order,
 * unenriched, one version each; `traces` lists their traces by first start.
 */
export async function getSessionTranscriptObservations(props: {
  projectId: string;
  sessionId: string;
  /** A start time in the session's first day, such as its earliest matching observation. */
  timestamp: Date;
}): Promise<
  | {
      unavailableReason: null;
      observations: SessionObservation[];
      traces: SessionTrace[];
    }
  | { unavailableReason: "too_large" | "too_many_observations" }
> {
  const rows = sessionDayRows(await readStructure(props));
  // The read stops one row past the cap, in start order: the session's first
  // day is complete unless every row read falls in it.
  if (rows.length > SESSION_TRANSCRIPT_LIMITS.maxObservations)
    return { unavailableReason: "too_many_observations" };
  if (totalEventBytes(rows) > SESSION_TRANSCRIPT_LIMITS.maxEventBytes)
    return { unavailableReason: "too_large" };
  const payloads = await readPayloads({ ...props, rows });
  if (payloads === "too_large") return { unavailableReason: "too_large" };
  return {
    unavailableReason: null,
    observations: joinPayloads(rows, payloads),
    traces: sessionTraces(rows),
  };
}
