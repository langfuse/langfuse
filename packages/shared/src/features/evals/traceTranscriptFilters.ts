import {
  evalFilterFields,
  type EvalFilterDefinition,
  type ObservationEvalColumnDef,
} from "./filterFields";

/** One observation must satisfy every condition to select its whole trace. */
const traceTranscriptFilterColumns: ObservationEvalColumnDef[] = [
  evalFilterFields.traceName,
  evalFilterFields.userId,
  evalFilterFields.sessionId,
  evalFilterFields.tags,
  evalFilterFields.metadata,
  evalFilterFields.name,
  evalFilterFields.type,
  evalFilterFields.environment,
  evalFilterFields.version,
  evalFilterFields.release,
  evalFilterFields.level,
  evalFilterFields.statusMessage,
  evalFilterFields.providedModelName,
  evalFilterFields.promptName,
  evalFilterFields.experimentId,
  evalFilterFields.experimentName,
  evalFilterFields.experimentDatasetId,
  evalFilterFields.isRootObservation,
  evalFilterFields.isExperimentItemRootSpan,
];

/**
 * One observation must satisfy every condition to select its whole session.
 * Experiment items run as standalone traces without a session.
 */
const sessionTranscriptFilterColumns: ObservationEvalColumnDef[] = [
  evalFilterFields.traceName,
  evalFilterFields.userId,
  evalFilterFields.tags,
  evalFilterFields.metadata,
  evalFilterFields.name,
  evalFilterFields.type,
  evalFilterFields.environment,
  evalFilterFields.version,
  evalFilterFields.release,
  evalFilterFields.level,
  evalFilterFields.statusMessage,
  evalFilterFields.providedModelName,
  evalFilterFields.promptName,
  evalFilterFields.isRootObservation,
];

/** Restrict operators to predicates exposed for matching a single observation. */
const transcriptFilterOperators: EvalFilterDefinition["operators"] = {
  string: ["=", "contains", "starts with", "ends with", "is not empty"],
  stringOptions: ["any of"],
  arrayOptions: ["any of", "all of"],
  stringObject: ["=", "contains", "starts with", "ends with", "is set"],
  boolean: ["="],
  null: [],
};

export const traceTranscriptFilterDefinition: EvalFilterDefinition = {
  columns: traceTranscriptFilterColumns,
  operators: transcriptFilterOperators,
};

export const sessionTranscriptFilterDefinition: EvalFilterDefinition = {
  columns: sessionTranscriptFilterColumns,
  operators: transcriptFilterOperators,
};

/** The longest time window one lookup of sessions matching a filter scans. */
export const MATCHING_SESSIONS_MAX_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
