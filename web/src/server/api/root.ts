import { reportRouter } from "@/src/features/reports/server/routers/reportRouter";
import { createTRPCRouter } from "@/src/server/api/trpc";
import { telemetryRouter } from "@/src/features/telemetry/server/telemetryRouter";
import { traceRouter } from "./routers/traces";
import { generationsRouter } from "./routers/generations";
import { eventsRouter } from "@/src/features/events/server/eventsRouter";
import { scoresRouter } from "./routers/scores";
import { scoreAnalyticsRouter } from "@/src/features/score-analytics/server/scoreAnalyticsRouter";
import { dashboardRouter } from "@/src/features/dashboard/server/dashboard-router";
import { projectsRouter } from "@/src/features/projects/server/projectsRouter";
import { projectApiKeysRouter } from "@/src/features/public-api/server/projectApiKeyRouter";
import { apiKeysRouter } from "@/src/features/apiKeys/server/trpc";
import { membersRouter } from "@/src/features/rbac/server/membersRouter";
import { groupsRouter } from "@/src/features/groups/server/groupsRouter";
import { userRouter } from "@/src/server/api/routers/users";
import { userAccountRouter } from "@/src/server/api/routers/userAccount";
import { datasetRouter } from "@/src/features/datasets/server/dataset-router";
import { cloudBillingRouter } from "@/src/ee/features/billing/server/cloudBillingRouter";
import { spendAlertRouter } from "@/src/ee/features/billing/server/spendAlertRouter";
import { observationsRouter } from "@/src/server/api/routers/observations";
import { sessionRouter } from "@/src/server/api/routers/sessions";
import { sessionViewsRouter } from "@/src/features/sessions/server/sessionViewsRouter";
import { promptRouter } from "@/src/features/prompts/server/routers/promptRouter";
import { modelRouter } from "@/src/server/api/routers/models";
import { organizationModelRouter } from "@/src/features/models/server/organizationRouter";
import { evalRouter } from "@/src/features/evals/server/router";
import { evaluatorRouter } from "@/src/features/evals/v2/server/evaluators/evaluatorRouter";
import { posthogIntegrationRouter } from "@/src/features/posthog-integration/posthog-integration-router";
import { mixpanelIntegrationRouter } from "@/src/features/mixpanel-integration/mixpanel-integration-router";
import { blobStorageIntegrationRouter } from "@/src/features/blobstorage-integration/blobstorage-integration-router";
import { externalMediaStorageRouter } from "@/src/ee/features/external-media-storage/server/router";
import { auditLogExportRouter } from "@/src/ee/features/audit-log-export/server/auditLogExportRouter";
import { llmApiKeyRouter } from "@/src/features/llm-api-key/server/router";
import { organizationLlmApiKeyRouter } from "@/src/features/llm-api-key/server/organizationRouter";
import { llmSchemaRouter } from "@/src/features/llm-schemas/server/router";
import { llmToolRouter } from "@/src/features/llm-tools/server/router";
import { organizationsRouter } from "@/src/features/organizations/server/organizationRouter";
import { organizationUsageRouter } from "@/src/features/organization-usage/server/organizationUsageRouter";
import { ingestionLimitsRouter } from "@/src/features/ingestion-limits/server/ingestionLimitsRouter";
import { organizationApiKeysRouter } from "@/src/features/public-api/server/organizationApiKeyRouter";
import { verifiedDomainRouter } from "@/src/ee/features/verified-domains/server/verifiedDomainRouter";
import { ssoConfigRouter } from "@/src/ee/features/multi-tenant-sso/server/ssoConfigRouter";
import { scoreConfigsRouter } from "@/src/server/api/routers/scoreConfigs";
import { publicRouter } from "@/src/server/api/routers/public";
import { credentialsRouter } from "@/src/features/auth-credentials/server/credentialsRouter";
import { batchExportRouter } from "@/src/features/batch-exports/server/batchExport";
import { utilsRouter } from "@/src/server/api/routers/utilities";
import { uiCustomizationRouter } from "@/src/ee/features/ui-customization/uiCustomizationRouter";
import { commentsRouter } from "@/src/server/api/routers/comments";
import { commentReactionsRouter } from "@/src/server/api/routers/commentReactions";
import { queueRouter } from "@/src/features/annotation-queues/server/annotationQueuesRouter";
import { queueItemRouter } from "@/src/features/annotation-queues/server/annotationQueueItemsRouter";
import { experimentsRouter } from "@/src/features/experiments/server/router";
import { mediaRouter } from "@/src/server/api/routers/media";
import { backgroundMigrationsRouter } from "@/src/features/background-migrations/server/background-migrations-router";
import { auditLogsRouter } from "./routers/auditLogs";
import { accessAuditLogRouter } from "@/src/ee/features/access-audit-log/server/accessAuditLogRouter";
import { publicSharingRouter } from "@/src/ee/features/public-sharing/server/publicSharingRouter";
import { tableRouter } from "@/src/features/table/server/tableRouter";
import { batchActionRouter } from "@/src/features/batch-actions/server/batchActionRouter";
import { cloudStatusRouter } from "@/src/features/cloud-status-notification/server/cloud-status-router";
import { dashboardWidgetRouter } from "./routers/dashboardWidgets";
import { TableViewPresetsRouter } from "@/src/server/api/routers/tableViewPresets";
import { automationsRouter } from "@/src/features/automations/server/router";
import { monitorsRouter } from "@/src/server/api/routers/monitors";
import { defaultEvalModelRouter } from "@/src/features/evals/server/defaultEvalModelRouter";
import { slackRouter } from "@/src/features/slack/server/router";
import { supportRouter } from "@/src/features/support-chat/trpc/supportRouter";
import { queueAssignmentRouter } from "@/src/features/annotation-queues/server/annotationQueueAssignmentsRouter";
import { naturalLanguageFilterRouter } from "@/src/features/natural-language-filters/server/router";
import { searchBarRouter } from "@/src/features/search-bar/server/router";
import { notificationPreferencesRouter } from "@/src/server/api/routers/notificationPreferences";
import { onboardingRouter } from "@/src/features/onboarding/server/onboardingRouter";
import { webCalloutsRouter } from "@/src/features/web-callouts/server/router";
import { inAppAgentRouter } from "@/src/features/in-app-agent/server/router";
import { v4TransitionRouter } from "@/src/features/v4/server/v4TransitionRouter";
import { aiGatewayRouter } from "@/src/features/ai-gateway/server/router";
import { topicsRouter } from "@/src/features/topics/server/topicsRouter";
import { organizationTopicsRouter } from "@/src/features/topics/server/organizationTopicsRouter";
import { skillRouter } from "@/src/features/skills/server/skill-router";
import { featureEnablementRequestsRouter } from "@/src/features/feature-enablement-requests/server/router";

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  featureEnablementRequests: featureEnablementRequestsRouter,
  topics: topicsRouter,
  annotationQueues: queueRouter,
  annotationQueueItems: queueItemRouter,
  annotationQueueAssignments: queueAssignmentRouter,
  batchExport: batchExportRouter,
  traces: traceRouter,
  sessions: sessionRouter,
  sessionViews: sessionViewsRouter,
  generations: generationsRouter,
  events: eventsRouter,
  scores: scoresRouter,
  scoreAnalytics: scoreAnalyticsRouter,
  scoreConfigs: scoreConfigsRouter,
  dashboard: dashboardRouter,
  organizations: organizationsRouter,
  organizationUsage: organizationUsageRouter,
  ingestionLimits: ingestionLimitsRouter,
  apiKeys: apiKeysRouter,
  organizationApiKeys: organizationApiKeysRouter,
  verifiedDomain: verifiedDomainRouter,
  ssoConfig: ssoConfigRouter,
  projects: projectsRouter,
  users: userRouter,
  userAccount: userAccountRouter,
  projectApiKeys: projectApiKeysRouter,
  members: membersRouter,
  groups: groupsRouter,
  datasets: datasetRouter,
  cloudBilling: cloudBillingRouter,
  spendAlerts: spendAlertRouter,
  observations: observationsRouter,
  prompts: promptRouter,
  models: modelRouter,
  evals: evalRouter,
  evalsV2: evaluatorRouter,
  defaultLlmModel: defaultEvalModelRouter,
  experiments: experimentsRouter,
  posthogIntegration: posthogIntegrationRouter,
  mixpanelIntegration: mixpanelIntegrationRouter,
  blobStorageIntegration: blobStorageIntegrationRouter,
  externalMediaStorage: externalMediaStorageRouter,
  llmApiKey: llmApiKeyRouter,
  organizationLlmApiKey: organizationLlmApiKeyRouter,
  organizationModels: organizationModelRouter,
  organizationTopics: organizationTopicsRouter,
  llmSchemas: llmSchemaRouter,
  llmTools: llmToolRouter,
  public: publicRouter,
  credentials: credentialsRouter,
  utilities: utilsRouter,
  uiCustomization: uiCustomizationRouter,
  comments: commentsRouter,
  commentReactions: commentReactionsRouter,
  media: mediaRouter,
  backgroundMigrations: backgroundMigrationsRouter,
  telemetry: telemetryRouter,
  auditLogs: auditLogsRouter,
  accessAuditLog: accessAuditLogRouter,
  auditLogExport: auditLogExportRouter,
  publicSharing: publicSharingRouter,
  table: tableRouter,
  batchAction: batchActionRouter,
  cloudStatus: cloudStatusRouter,
  dashboardWidgets: dashboardWidgetRouter,
  TableViewPresets: TableViewPresetsRouter,
  automations: automationsRouter,
  monitors: monitorsRouter,
  slack: slackRouter,
  supportRouter: supportRouter,
  onboarding: onboardingRouter,
  naturalLanguageFilters: naturalLanguageFilterRouter,
  searchBar: searchBarRouter,
  notificationPreferences: notificationPreferencesRouter,
  webCallouts: webCalloutsRouter,
  inAppAgent: inAppAgentRouter,
  v4Transition: v4TransitionRouter,
  aiGateway: aiGatewayRouter,
  skills: skillRouter,
  reports: reportRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
