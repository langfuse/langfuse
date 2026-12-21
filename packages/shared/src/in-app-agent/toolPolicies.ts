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
  /** Required in the same project as the primary scope. */
  additionalScopes?: readonly ProjectScope[];
  /**
   * When the model sees the tool's definition:
   * - `deferred`: stays out of the context until native tool search returns it.
   * - `eager`: loaded from the first request, for the tools a first
   *   investigation needs.
   */
  loading: "eager" | "deferred";
};

const topicsWrite = {
  approval: "ask",
  scope: "topics:CUD",
  additionalScopes: ["topics:read"],
  loading: "deferred",
} as const;

// Exhaustive approval policy for Langfuse MCP tools. Keys use the unprefixed
// MCP registry names and are the source of truth for the tool-name type below.
// Exhaustiveness against web's MCP tool registry is enforced by type and runtime
// assertions in web's in-app-agent MCP policy servertest, so new MCP tools must
// be classified before the in-app agent can offer them. Client-safe: the
// approval card reads it to offer auto mode.
// prettier-ignore
export const IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES = {
  getReport:                    { approval: "none",   scope: "reports:read",                   loading: "deferred"                                  },
  getReportDocument:            { approval: "none",   scope: "reports:read",                   loading: "deferred"                                  },
  patchReportDraft:             { approval: "none",   scope: "reports:CUD",                    loading: "deferred", allowWithoutWriteApproval: true },
  validateReport:               { approval: "none",   scope: "reports:read",                   loading: "deferred"                                  },
  listAnnotationQueues:         { approval: "none",   scope: "annotationQueues:read",          loading: "deferred"                                  },
  createAnnotationQueue:        { approval: "ask",    scope: "annotationQueues:CUD",           loading: "deferred"                                  },
  getAnnotationQueue:           { approval: "none",   scope: "annotationQueues:read",          loading: "deferred"                                  },
  listAnnotationQueueItems:     { approval: "none",   scope: "annotationQueues:read",          loading: "deferred"                                  },
  getAnnotationQueueItem:       { approval: "none",   scope: "annotationQueues:read",          loading: "deferred"                                  },
  createAnnotationQueueItem:    { approval: "ask",    scope: "annotationQueues:CUD",           loading: "deferred"                                  },
  batchCreateQueueItems:        { approval: "ask",    scope: "annotationQueues:CUD",           loading: "deferred"                                  },
  updateAnnotationQueueItem:    { approval: "ask",    scope: "annotationQueues:CUD",           loading: "deferred"                                  },
  deleteAnnotationQueueItem:    { approval: "always", scope: "annotationQueues:CUD",           loading: "deferred"                                  },
  createQueueAssignment:        { approval: "ask",    scope: "annotationQueueAssignments:CUD", loading: "deferred"                                  },
  deleteQueueAssignment:        { approval: "always", scope: "annotationQueueAssignments:CUD", loading: "deferred"                                  },
  createComment:                { approval: "ask",    scope: "comments:CUD",                   loading: "deferred"                                  },
  listComments:                 { approval: "none",   scope: "comments:read",                  loading: "deferred"                                  },
  getComment:                   { approval: "none",   scope: "comments:read",                  loading: "deferred"                                  },
  upsertDataset:                { approval: "ask",    scope: "datasets:CUD",                   loading: "deferred"                                  },
  listDatasets:                 { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  getDataset:                   { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  upsertDatasetItem:            { approval: "ask",    scope: "datasets:CUD",                   loading: "deferred"                                  },
  batchUpsertDatasetItems:      { approval: "ask",    scope: "datasets:CUD",                   loading: "deferred"                                  },
  listDatasetItems:             { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  getDatasetItem:               { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  deleteDatasetItem:            { approval: "always", scope: "datasets:CUD",                   loading: "deferred"                                  },
  createDatasetRunItem:         { approval: "ask",    scope: "datasets:CUD",                   loading: "deferred"                                  },
  listDatasetRunItems:          { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  listDatasetRuns:              { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  getDatasetRun:                { approval: "none",   scope: "datasets:read",                  loading: "deferred"                                  },
  deleteDatasetRun:             { approval: "always", scope: "datasets:CUD",                   loading: "deferred"                                  },
  listEvaluators:               { approval: "none",   scope: "evaluator:read",                 loading: "deferred"                                  },
  listEvaluatorTemplates:       { approval: "none",   scope: "evaluator:read",                 loading: "deferred"                                  },
  getEvaluator:                 { approval: "none",   scope: "evaluator:read",                 loading: "deferred"                                  },
  testEvaluator:                { approval: "ask",    scope: "evaluator:CUD",                  loading: "deferred"                                  },
  createEvaluator:              { approval: "ask",    scope: "evaluator:CUD",                  loading: "deferred"                                  },
  updateEvaluator:              { approval: "ask",    scope: "evaluator:CUD",                  loading: "deferred"                                  },
  deleteEvaluator:              { approval: "always", scope: "evaluator:CUD",                  loading: "deferred"                                  },
  listEvaluationRules:          { approval: "none",   scope: "evaluationRule:read",            loading: "deferred"                                  },
  getEvaluationRule:            { approval: "none",   scope: "evaluationRule:read",            loading: "deferred"                                  },
  createEvaluationRule:         { approval: "ask",    scope: "evaluationRule:CUD",             loading: "deferred"                                  },
  updateEvaluationRule:         { approval: "ask",    scope: "evaluationRule:CUD",             loading: "deferred"                                  },
  attachEvaluatorToRule:        { approval: "ask",    scope: "evaluationRule:CUD",             loading: "deferred"                                  },
  detachEvaluatorFromRule:      { approval: "ask",    scope: "evaluationRule:CUD",             loading: "deferred"                                  },
  deleteEvaluationRule:         { approval: "always", scope: "evaluationRule:CUD",             loading: "deferred"                                  },
  runBatchEvaluation:           { approval: "ask",    scope: "evaluationRule:CUD",             loading: "deferred"                                  },
  getDefaultEvaluationModel:    { approval: "none",   scope: "evalDefaultModel:read",          loading: "deferred"                                  },
  setDefaultEvaluationModel:    { approval: "ask",    scope: "evalDefaultModel:CUD",           loading: "deferred"                                  },
  deleteDefaultEvaluationModel: { approval: "always", scope: "evalDefaultModel:CUD",           loading: "deferred"                                  },
  listExperiments:              { approval: "none",   scope: "promptExperiments:read",         loading: "deferred"                                  },
  listExperimentItems:          { approval: "none",   scope: "promptExperiments:read",         loading: "deferred"                                  },
  submitFeedback:               { approval: "ask",    scope: "project:read",                   loading: "deferred"                                  },
  getHealth:                    { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  getMedia:                     { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  getExternalMediaStorage:      { approval: "none",   scope: "integrations:CRUD",              loading: "deferred"                                  },
  configureMediaStorage:        { approval: "ask",    scope: "integrations:CRUD",              loading: "deferred"                                  },
  deleteExternalMediaStorage:   { approval: "always", scope: "integrations:CRUD",              loading: "deferred"                                  },
  testExternalMediaStorage:     { approval: "none",   scope: "integrations:CRUD",              loading: "deferred"                                  },
  queryMetrics:                 { approval: "none",   scope: "project:read",                   loading: "eager"                                     },
  getMetricsSchema:             { approval: "none",   scope: "project:read",                   loading: "eager"                                     },
  renderWidget:                 { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  listModels:                   { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  createModel:                  { approval: "ask",    scope: "models:CUD",                     loading: "deferred"                                  },
  getModel:                     { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  deleteModel:                  { approval: "always", scope: "models:CUD",                     loading: "deferred"                                  },
  listLlmConnections:           { approval: "none",   scope: "llmApiKeys:read",                loading: "deferred"                                  },
  listObservations:             { approval: "none",   scope: "project:read",                   loading: "eager"                                     },
  getObservation:               { approval: "none",   scope: "project:read",                   loading: "eager"                                     },
  getObservationFieldSchema:    { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  getObservationFilterSchema:   { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  getObservationFilterValues:   { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  getPrompt:                    { approval: "none",   scope: "prompts:read",                   loading: "deferred"                                  },
  getPromptUnresolved:          { approval: "none",   scope: "prompts:read",                   loading: "deferred"                                  },
  listAlerts:                   { approval: "none",   scope: "alerts:read",                    loading: "deferred"                                  },
  getAlert:                     { approval: "none",   scope: "alerts:read",                    loading: "deferred"                                  },
  listPrompts:                  { approval: "none",   scope: "prompts:read",                   loading: "deferred"                                  },
  createTextPrompt:             { approval: "ask",    scope: "prompts:CUD",                    loading: "deferred"                                  },
  createChatPrompt:             { approval: "ask",    scope: "prompts:CUD",                    loading: "deferred"                                  },
  updatePromptLabels:           { approval: "always", scope: "prompts:CUD",                    loading: "deferred"                                  },
  listSkills:                   { approval: "none",   scope: "skills:read",                    loading: "deferred"                                  },
  getSkill:                     { approval: "none",   scope: "skills:read",                    loading: "deferred"                                  },
  loadSkill:                    { approval: "none",   scope: "skills:read",                    loading: "deferred"                                  },
  loadSkillResource:            { approval: "none",   scope: "skills:read",                    loading: "deferred"                                  },
  createSkillVersion:           { approval: "ask",    scope: "skills:CUD",                     loading: "deferred"                                  },
  updateSkillLabels:            { approval: "always", scope: "skills:CUD",                     loading: "deferred"                                  },
  updateSkillTags:              { approval: "ask",    scope: "skills:CUD",                     loading: "deferred"                                  },
  listScores:                   { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  getScore:                     { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
  createScore:                  { approval: "ask",    scope: "scores:save",                    loading: "deferred"                                  },
  batchCreateScores:            { approval: "ask",    scope: "scores:save",                    loading: "deferred"                                  },
  listScoreConfigs:             { approval: "none",   scope: "scoreConfigs:read",              loading: "deferred"                                  },
  getScoreConfig:               { approval: "none",   scope: "scoreConfigs:read",              loading: "deferred"                                  },
  createScoreConfig:            { approval: "ask",    scope: "scoreConfigs:CUD",               loading: "deferred"                                  },
  updateScoreConfig:            { approval: "ask",    scope: "scoreConfigs:CUD",               loading: "deferred"                                  },
  deleteScoreConfig:            { approval: "always", scope: "scoreConfigs:CUD",               loading: "deferred"                                  },
  createDashboardWidget:        { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  convertDashboardPlacement:    { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  saveDashboardWidget:          { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  getDashboardWidgetGuide:      { approval: "none",   scope: "dashboards:read",                loading: "deferred"                                  },
  listDashboardWidgets:         { approval: "none",   scope: "dashboards:read",                loading: "deferred"                                  },
  getDashboardWidget:           { approval: "none",   scope: "dashboards:read",                loading: "deferred"                                  },
  updateDashboardWidget:        { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  deleteDashboardWidget:        { approval: "always", scope: "dashboards:CUD",                 loading: "deferred"                                  },
  listDashboards:               { approval: "none",   scope: "dashboards:read",                loading: "deferred"                                  },
  getDashboard:                 { approval: "none",   scope: "dashboards:read",                loading: "deferred"                                  },
  createDashboard:              { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  updateDashboard:              { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  deleteDashboard:              { approval: "always", scope: "dashboards:CUD",                 loading: "deferred"                                  },
  addDashboardPlacement:        { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  updateDashboardPlacement:     { approval: "ask",    scope: "dashboards:CUD",                 loading: "deferred"                                  },
  deleteDashboardPlacement:     { approval: "always", scope: "dashboards:CUD",                 loading: "deferred"                                  },
  listTopicFacets:              { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  listTopics:                   { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  listTopicMaps:                { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  listTopicSummaries:           { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  listTopicAssignments:         { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  getTopicFacet:                { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  getTopicMap:                  { approval: "none",   scope: "topics:read",                    loading: "deferred"                                  },
  previewTopicMap:              { approval: "none",   scope: "topics:read",                    loading: "deferred", additionalScopes: ["traces:read"] },
  testTopicFacet:               { ...topicsWrite, additionalScopes: [...topicsWrite.additionalScopes, "traces:read"] },
  createTopicFacet: topicsWrite,
  updateTopicFacet: topicsWrite,
  createLiveTopicMap: topicsWrite,
  createTopicSnapshot: topicsWrite,
  updateTopicMap: topicsWrite,
  refreshTopicMap: topicsWrite,
  deleteTopicMap: { ...topicsWrite, approval: "always" },
  getV4MigrationData:           { approval: "none",   scope: "project:read",                   loading: "deferred"                                  },
} satisfies Record<string, InAppAgentMcpToolPolicy>;

export type InAppAgentLangfuseMcpToolName =
  keyof typeof IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES;

export function getInAppAgentMcpToolRequiredScopes(
  toolName: InAppAgentLangfuseMcpToolName,
): readonly ProjectScope[] {
  const policy: InAppAgentMcpToolPolicy =
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[toolName];

  return [policy.scope, ...(policy.additionalScopes ?? [])];
}

export function isInAppAgentAutomationPreApprovableTool(
  toolName: string,
): toolName is InAppAgentLangfuseMcpToolName {
  if (!Object.hasOwn(IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES, toolName)) {
    return false;
  }

  const policy: InAppAgentMcpToolPolicy =
    IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES[
      toolName as InAppAgentLangfuseMcpToolName
    ];

  return policy.approval === "ask" || policy.allowWithoutWriteApproval === true;
}

export const IN_APP_AGENT_AUTOMATION_PREAPPROVABLE_MCP_TOOL_NAMES: readonly InAppAgentLangfuseMcpToolName[] =
  (
    Object.keys(
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
    ) as InAppAgentLangfuseMcpToolName[]
  ).filter((toolName) => isInAppAgentAutomationPreApprovableTool(toolName));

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
