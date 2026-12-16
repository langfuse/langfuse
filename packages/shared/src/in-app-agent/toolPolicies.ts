import type { ProjectScope } from "../features/rbac/projectAccessRights";

/**
 * When Halo asks before running a Langfuse MCP tool:
 * - `none`: never asks.
 * - `ask`: asks, unless the conversation is in auto mode.
 * - `always`: asks even in auto mode.
 */
type InAppAgentToolApproval = "none" | "ask" | "always";

export type InAppAgentMcpToolPolicy = {
  approval: InAppAgentToolApproval;
  /** A mutating tool the in-app agent key may call without a write approval. */
  allowWithoutWriteApproval?: true;
  scope: ProjectScope;
};

// Exhaustive approval policy for Langfuse MCP tools. Keys use the unprefixed
// MCP registry names and are the source of truth for the tool-name type below.
// Exhaustiveness against web's MCP tool registry is enforced by type and runtime
// assertions in web's in-app-agent MCP policy servertest, so new MCP tools must
// be classified before the in-app agent can offer them. Client-safe: the
// approval card reads it to offer auto mode.
export const IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES = {
  getReport: { approval: "none", scope: "reports:read" },
  getReportDocument: { approval: "none", scope: "reports:read" },
  patchReportDraft: {
    approval: "none",
    allowWithoutWriteApproval: true,
    scope: "reports:CUD",
  },
  validateReport: { approval: "none", scope: "reports:read" },
  listAnnotationQueues: { approval: "none", scope: "annotationQueues:read" },
  createAnnotationQueue: { approval: "ask", scope: "annotationQueues:CUD" },
  getAnnotationQueue: { approval: "none", scope: "annotationQueues:read" },
  listAnnotationQueueItems: {
    approval: "none",
    scope: "annotationQueues:read",
  },
  getAnnotationQueueItem: { approval: "none", scope: "annotationQueues:read" },
  createAnnotationQueueItem: { approval: "ask", scope: "annotationQueues:CUD" },
  batchCreateQueueItems: { approval: "ask", scope: "annotationQueues:CUD" },
  updateAnnotationQueueItem: { approval: "ask", scope: "annotationQueues:CUD" },
  deleteAnnotationQueueItem: {
    approval: "always",
    scope: "annotationQueues:CUD",
  },
  createQueueAssignment: {
    approval: "ask",
    scope: "annotationQueueAssignments:CUD",
  },
  deleteQueueAssignment: {
    approval: "always",
    scope: "annotationQueueAssignments:CUD",
  },
  createComment: { approval: "ask", scope: "comments:CUD" },
  listComments: { approval: "none", scope: "comments:read" },
  getComment: { approval: "none", scope: "comments:read" },
  upsertDataset: { approval: "ask", scope: "datasets:CUD" },
  listDatasets: { approval: "none", scope: "datasets:read" },
  getDataset: { approval: "none", scope: "datasets:read" },
  upsertDatasetItem: { approval: "ask", scope: "datasets:CUD" },
  batchUpsertDatasetItems: { approval: "ask", scope: "datasets:CUD" },
  listDatasetItems: { approval: "none", scope: "datasets:read" },
  getDatasetItem: { approval: "none", scope: "datasets:read" },
  deleteDatasetItem: { approval: "always", scope: "datasets:CUD" },
  createDatasetRunItem: { approval: "ask", scope: "datasets:CUD" },
  listDatasetRunItems: { approval: "none", scope: "datasets:read" },
  listDatasetRuns: { approval: "none", scope: "datasets:read" },
  getDatasetRun: { approval: "none", scope: "datasets:read" },
  deleteDatasetRun: { approval: "always", scope: "datasets:CUD" },
  listEvaluators: { approval: "none", scope: "evaluator:read" },
  listEvaluatorTemplates: { approval: "none", scope: "evaluator:read" },
  getEvaluator: { approval: "none", scope: "evaluator:read" },
  testEvaluator: { approval: "ask", scope: "evaluator:CUD" },
  createEvaluator: { approval: "ask", scope: "evaluator:CUD" },
  updateEvaluator: { approval: "ask", scope: "evaluator:CUD" },
  deleteEvaluator: { approval: "always", scope: "evaluator:CUD" },
  listEvaluationRules: { approval: "none", scope: "evaluationRule:read" },
  getEvaluationRule: { approval: "none", scope: "evaluationRule:read" },
  createEvaluationRule: { approval: "ask", scope: "evaluationRule:CUD" },
  updateEvaluationRule: { approval: "ask", scope: "evaluationRule:CUD" },
  attachEvaluatorToRule: { approval: "ask", scope: "evaluationRule:CUD" },
  detachEvaluatorFromRule: { approval: "ask", scope: "evaluationRule:CUD" },
  deleteEvaluationRule: { approval: "always", scope: "evaluationRule:CUD" },
  runBatchEvaluation: { approval: "ask", scope: "evaluationRule:CUD" },
  getDefaultEvaluationModel: {
    approval: "none",
    scope: "evalDefaultModel:read",
  },
  setDefaultEvaluationModel: { approval: "ask", scope: "evalDefaultModel:CUD" },
  deleteDefaultEvaluationModel: {
    approval: "always",
    scope: "evalDefaultModel:CUD",
  },
  listExperiments: { approval: "none", scope: "promptExperiments:read" },
  listExperimentItems: { approval: "none", scope: "promptExperiments:read" },
  submitFeedback: { approval: "ask", scope: "project:read" },
  getHealth: { approval: "none", scope: "project:read" },
  getMedia: { approval: "none", scope: "project:read" },
  getExternalMediaStorage: { approval: "none", scope: "integrations:CRUD" },
  configureMediaStorage: { approval: "ask", scope: "integrations:CRUD" },
  deleteExternalMediaStorage: {
    approval: "always",
    scope: "integrations:CRUD",
  },
  testExternalMediaStorage: { approval: "none", scope: "integrations:CRUD" },
  queryMetrics: { approval: "none", scope: "project:read" },
  getMetricsSchema: { approval: "none", scope: "project:read" },
  renderWidget: { approval: "none", scope: "project:read" },
  listModels: { approval: "none", scope: "project:read" },
  createModel: { approval: "ask", scope: "models:CUD" },
  getModel: { approval: "none", scope: "project:read" },
  deleteModel: { approval: "always", scope: "models:CUD" },
  listLlmConnections: { approval: "none", scope: "llmApiKeys:read" },
  listObservations: { approval: "none", scope: "project:read" },
  getObservation: { approval: "none", scope: "project:read" },
  getObservationFieldSchema: { approval: "none", scope: "project:read" },
  getObservationFilterSchema: { approval: "none", scope: "project:read" },
  getObservationFilterValues: { approval: "none", scope: "project:read" },
  getPrompt: { approval: "none", scope: "prompts:read" },
  getPromptUnresolved: { approval: "none", scope: "prompts:read" },
  listAlerts: { approval: "none", scope: "alerts:read" },
  getAlert: { approval: "none", scope: "alerts:read" },
  listPrompts: { approval: "none", scope: "prompts:read" },
  createTextPrompt: { approval: "ask", scope: "prompts:CUD" },
  createChatPrompt: { approval: "ask", scope: "prompts:CUD" },
  updatePromptLabels: { approval: "always", scope: "prompts:CUD" },
  listSkills: { approval: "none", scope: "skills:read" },
  getSkill: { approval: "none", scope: "skills:read" },
  loadSkill: { approval: "none", scope: "skills:read" },
  loadSkillResource: { approval: "none", scope: "skills:read" },
  createSkillVersion: { approval: "ask", scope: "skills:CUD" },
  updateSkillLabels: { approval: "always", scope: "skills:CUD" },
  updateSkillTags: { approval: "ask", scope: "skills:CUD" },
  listScores: { approval: "none", scope: "project:read" },
  getScore: { approval: "none", scope: "project:read" },
  createScore: { approval: "ask", scope: "scores:save" },
  batchCreateScores: { approval: "ask", scope: "scores:save" },
  listScoreConfigs: { approval: "none", scope: "scoreConfigs:read" },
  getScoreConfig: { approval: "none", scope: "scoreConfigs:read" },
  createScoreConfig: { approval: "ask", scope: "scoreConfigs:CUD" },
  updateScoreConfig: { approval: "ask", scope: "scoreConfigs:CUD" },
  deleteScoreConfig: { approval: "always", scope: "scoreConfigs:CUD" },
  createDashboardWidget: { approval: "ask", scope: "dashboards:CUD" },
  convertDashboardPlacement: { approval: "ask", scope: "dashboards:CUD" },
  saveDashboardWidget: { approval: "ask", scope: "dashboards:CUD" },
  getDashboardWidgetGuide: { approval: "none", scope: "dashboards:read" },
  listDashboardWidgets: { approval: "none", scope: "dashboards:read" },
  getDashboardWidget: { approval: "none", scope: "dashboards:read" },
  updateDashboardWidget: { approval: "ask", scope: "dashboards:CUD" },
  deleteDashboardWidget: { approval: "always", scope: "dashboards:CUD" },
  listDashboards: { approval: "none", scope: "dashboards:read" },
  getDashboard: { approval: "none", scope: "dashboards:read" },
  createDashboard: { approval: "ask", scope: "dashboards:CUD" },
  updateDashboard: { approval: "ask", scope: "dashboards:CUD" },
  deleteDashboard: { approval: "always", scope: "dashboards:CUD" },
  addDashboardPlacement: { approval: "ask", scope: "dashboards:CUD" },
  updateDashboardPlacement: { approval: "ask", scope: "dashboards:CUD" },
  deleteDashboardPlacement: { approval: "always", scope: "dashboards:CUD" },
  listTopicFacets: { approval: "none", scope: "topics:read" },
  listTopics: { approval: "none", scope: "topics:read" },
  listTopicMaps: { approval: "none", scope: "topics:read" },
  listTopicSummaries: { approval: "none", scope: "topics:read" },
  listTopicAssignments: { approval: "none", scope: "topics:read" },
  getV4MigrationData: { approval: "none", scope: "project:read" },
} satisfies Record<string, InAppAgentMcpToolPolicy>;

export type InAppAgentLangfuseMcpToolName =
  keyof typeof IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES;

export const IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX = "langfuse_" as const;

export function toInAppAgentPrefixedMcpToolName<
  TToolName extends InAppAgentLangfuseMcpToolName,
>(
  toolName: TToolName,
): `${typeof IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX}${TToolName}` {
  return `${IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX}${toolName}`;
}

type InAppAgentSkillToolRequirement = {
  readonly requiredMcpTools: readonly InAppAgentLangfuseMcpToolName[];
};

/**
 * Halo skills that require specific Langfuse MCP tools to be present in the
 * run. Any listed skill is hidden from the skill catalog unless every required
 * MCP tool is available.
 */
export const IN_APP_AGENT_SKILL_TOOL_REQUIREMENTS = {
  reports: {
    requiredMcpTools: ["patchReportDraft"],
  },
} as const satisfies Record<string, InAppAgentSkillToolRequirement>;

export function isInAppAgentSkillAvailable(
  skillName: string,
  availableTools: Readonly<Record<string, unknown>>,
): boolean {
  if (!Object.hasOwn(IN_APP_AGENT_SKILL_TOOL_REQUIREMENTS, skillName)) {
    return true;
  }

  const { requiredMcpTools } =
    IN_APP_AGENT_SKILL_TOOL_REQUIREMENTS[
      skillName as keyof typeof IN_APP_AGENT_SKILL_TOOL_REQUIREMENTS
    ];

  return requiredMcpTools.every((toolName) =>
    Object.hasOwn(availableTools, toInAppAgentPrefixedMcpToolName(toolName)),
  );
}

/** Accepts registry or `langfuse_`-prefixed names; unknown tools always ask. */
export function isInAppAgentAutoModeTool(toolName: string): boolean {
  const registryToolName = toolName.startsWith(
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX,
  )
    ? toolName.slice(IN_APP_AGENT_LANGFUSE_MCP_TOOL_PREFIX.length)
    : toolName;

  const policies: Partial<Record<string, InAppAgentMcpToolPolicy>> =
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES;

  return policies[registryToolName]?.approval === "ask";
}
