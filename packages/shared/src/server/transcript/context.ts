import type { OrderedObservation } from "./ordering";
import { assembleTranscript } from "./transcript";
import type { JsonValue } from "../../utils/normalized-io/types";
import type {
  ExecutionIssue,
  Transcript,
  TranscriptContext,
  TranscriptObservation,
  TranscriptOptions,
} from "./types";

const STATUS_MESSAGE_MAX_CHARACTERS = 1_000;

/** Check if an observation's level and status message make it an execution issue. */
export function isExecutionIssue<
  T extends Pick<TranscriptObservation, "level" | "statusMessage">,
>(observation: T): observation is T & { level: ExecutionIssue["level"] } {
  return (
    observation.level === "ERROR" ||
    (observation.level === "WARNING" && Boolean(observation.statusMessage))
  );
}

function toExecutionIssue(
  observation: OrderedObservation & { level: ExecutionIssue["level"] },
): ExecutionIssue {
  return {
    observationId: observation.id,
    traceId: observation.traceId,
    type: observation.type,
    name: observation.name ?? null,
    level: observation.level,
    statusMessage: observation.statusMessage
      ? observation.statusMessage.slice(0, STATUS_MESSAGE_MAX_CHARACTERS)
      : null,
    startTime: observation.startTime,
    // ClickHouse stores a root's parent_span_id as an empty string.
    parentObservationId: observation.parentObservationId || null,
  };
}

/** Execution issues of all supplied observations, in the given order. */
function collectExecutionIssues(
  observations: OrderedObservation[],
): ExecutionIssue[] {
  const issues: ExecutionIssue[] = [];
  for (const observation of observations)
    if (isExecutionIssue(observation))
      issues.push(toExecutionIssue(observation));
  return issues;
}

/**
 * Assemble the transcript and collect execution issues from the same ordered
 * observations. Null when there is no transcript: issues are only reported
 * alongside a conversation. Options apply to the transcript only.
 */
export function assembleTranscriptContext(
  orderedObservations: OrderedObservation[],
  options?: TranscriptOptions,
): TranscriptContext | null {
  const transcript = assembleTranscript(orderedObservations, options);
  if (!transcript) return null;
  return {
    transcript,
    executionIssues: collectExecutionIssues(orderedObservations),
  };
}

/** The trace root's I/O; stored only when no transcript can be assembled. */
export type RootIO = { input: JsonValue | null; output: JsonValue | null };

/** What events dispatch stores per trace. */
export type TranscriptInputs = {
  transcript: Transcript | null;
  executionIssues: ExecutionIssue[];
  rootIO: RootIO | null;
};

const presentValue = (value: unknown): JsonValue | null =>
  value === undefined ||
  value === null ||
  value === "" ||
  (typeof value === "object" && Object.keys(value).length === 0)
    ? null
    : (value as JsonValue);

/** The root the Topics renderer picks: no parent, or a parent outside the trace. */
function collectRootIO(observations: OrderedObservation[]): RootIO | null {
  const ids = new Set(observations.map(({ id }) => id));
  const root = observations.find(
    ({ parentObservationId }) =>
      !parentObservationId || !ids.has(parentObservationId),
  );
  const input = presentValue(root?.input);
  const output = presentValue(root?.output);
  return input === null && output === null ? null : { input, output };
}

/**
 * The transcript context plus, when no transcript assembles, the root's I/O.
 * Some applications record the conversation only on the root span while their
 * generations carry tool definitions alone; the root I/O stands in for them.
 */
export function assembleTranscriptInputs(
  orderedObservations: OrderedObservation[],
): TranscriptInputs {
  const context = assembleTranscriptContext(orderedObservations);
  if (context) return { ...context, rootIO: null };
  const rootIO = collectRootIO(orderedObservations);
  return {
    transcript: null,
    // Issues travel with the root I/O, as they do with a transcript.
    executionIssues: rootIO ? collectExecutionIssues(orderedObservations) : [],
    rootIO,
  };
}
