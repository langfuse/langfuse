export const EVALUATOR_EMPTY_STATE_DOCS_HREF =
  "https://langfuse.com/docs/evaluation/overview";

/** Catalog templates shown as starting points in the evaluators empty state. */
export const EVALUATOR_EMPTY_STATE_TEMPLATE_KEYS = [
  "conversation-signals",
  "user-disagreement",
  "quality-criterion",
] as const;

export const EVALUATOR_EMPTY_STATE_TRACE_TEMPLATE_KEYS = [
  "conversation-signals",
  "agent-execution-quality",
  "quality-criterion",
] as const;
