import {
  TRACE_TRANSCRIPT_EVAL_COLUMN,
  type ObservationVariableMapping,
} from "@langfuse/shared";
import isEqual from "lodash/isEqual";

/**
 * A trace rule reads only threads: a threads mapping keeps its JSON path, any
 * other variable stays unmapped until the rule maps it.
 */
function traceTranscriptMapping(mapping: ObservationVariableMapping[]) {
  return mapping.map((entry) =>
    entry.selectedColumnId === TRACE_TRANSCRIPT_EVAL_COLUMN
      ? {
          templateVariable: entry.templateVariable,
          selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
          jsonSelector: entry.jsonSelector ?? null,
        }
      : {
          templateVariable: entry.templateVariable,
          selectedColumnId: "",
          jsonSelector: null,
        },
  );
}

/** An assignment inherits the evaluator's mapping (null) unless the rule changes it. */
export function traceTranscriptAssignments(
  assignments: {
    evaluatorId: string;
    variableMapping: ObservationVariableMapping[] | null;
    defaultVariableMapping?: ObservationVariableMapping[] | null;
  }[],
) {
  return assignments.map(
    ({ evaluatorId, variableMapping, defaultVariableMapping }) => {
      if (variableMapping === null) return { evaluatorId, variableMapping };
      const mapping = traceTranscriptMapping(variableMapping);
      const inheritsDefault = isEqual(
        mapping,
        traceTranscriptMapping(defaultVariableMapping ?? []),
      );
      return { evaluatorId, variableMapping: inheritsDefault ? null : mapping };
    },
  );
}
