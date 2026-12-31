const TASK_LABELS: Record<string, string> = {
  runBatchEvaluation: "Batch evaluation",
  createTopicSnapshot: "Topic snapshot",
};

/** A readable name for the tool a background task runs. */
export function getInAppAgentTaskLabel(toolName: string): string {
  return TASK_LABELS[toolName] ?? toolName;
}
