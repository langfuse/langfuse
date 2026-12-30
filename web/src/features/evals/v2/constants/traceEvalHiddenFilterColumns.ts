/**
 * Trace eval pickers hide these until trace evaluations pass experiment
 * context. Rule validation still accepts them, so saved filters keep working.
 */
export const TRACE_EVAL_HIDDEN_FILTER_COLUMNS: ReadonlySet<string> = new Set([
  "experimentId",
  "experimentName",
  "experimentDatasetId",
  "isExperimentItemRootSpan",
]);
