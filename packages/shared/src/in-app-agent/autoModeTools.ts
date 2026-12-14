import type { InAppAgentApprovalGatedToolName } from "./server/mcpPolicy";

/**
 * Whether auto mode approves each approval-gated Langfuse tool. Every such
 * tool must be listed; `false` keeps it asking even in auto mode.
 */
const IN_APP_AGENT_AUTO_MODE_TOOLS = {
  createAnnotationQueue: true,
  createAnnotationQueueItem: true,
  batchCreateAnnotationQueueItems: true,
  updateAnnotationQueueItem: true,
  deleteAnnotationQueueItem: false,
  createAnnotationQueueAssignment: true,
  deleteAnnotationQueueAssignment: false,
  createComment: true,
  upsertDataset: true,
  upsertDatasetItem: true,
  batchUpsertDatasetItems: true,
  deleteDatasetItem: false,
  createDatasetRunItem: true,
  deleteDatasetRun: false,
  testEvaluator: true,
  createEvaluator: true,
  updateEvaluator: true,
  deleteEvaluator: false,
  createEvaluationRule: true,
  updateEvaluationRule: true,
  attachEvaluatorToEvaluationRule: true,
  detachEvaluatorFromEvaluationRule: true,
  deleteEvaluationRule: false,
  runBatchEvaluation: true,
  setDefaultEvaluationModel: true,
  deleteDefaultEvaluationModel: false,
  submitFeedback: true,
  configureExternalMediaStorage: true,
  deleteExternalMediaStorage: false,
  createModel: true,
  deleteModel: false,
  createTextPrompt: true,
  createChatPrompt: true,
  updatePromptLabels: false,
  createSkillVersion: true,
  updateSkillLabels: false,
  updateSkillTags: true,
  createScore: true,
  batchCreateScores: true,
  createScoreConfig: true,
  updateScoreConfig: true,
  deleteScoreConfig: false,
  createDashboardWidget: true,
  convertDashboardPlacement: true,
  saveDashboardWidget: true,
  updateDashboardWidget: true,
  deleteDashboardWidget: false,
  createDashboard: true,
  updateDashboard: true,
  deleteDashboard: false,
  addDashboardPlacement: true,
  updateDashboardPlacement: true,
  deleteDashboardPlacement: false,
} satisfies Record<InAppAgentApprovalGatedToolName, boolean>;

/** Accepts registry or `langfuse_`-prefixed names; unknown tools always ask. */
export function isInAppAgentAutoModeTool(toolName: string): boolean {
  const registryToolName = toolName.startsWith("langfuse_")
    ? toolName.slice("langfuse_".length)
    : toolName;

  const autoModeTools: Partial<Record<string, boolean>> =
    IN_APP_AGENT_AUTO_MODE_TOOLS;

  return autoModeTools[registryToolName] === true;
}
