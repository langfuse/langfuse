import { expect, it } from "vitest";
import { appRouter } from "@/src/server/api/root";
import { accessAuditLogRouter } from "@/src/ee/features/access-audit-log/server/accessAuditLogRouter";
import { aiGatewayRouter } from "@/src/features/ai-gateway/server/router";
import { automationsRouter } from "@/src/features/automations/server/router";
import { credentialsRouter } from "@/src/features/auth-credentials/server/credentialsRouter";
import { datasetRouter } from "@/src/features/datasets/server/dataset-router";
import { evaluatorRouter } from "@/src/features/evals/v2/server/evaluators/evaluatorRouter";
import { eventsRouter } from "@/src/features/events/server/eventsRouter";
import { featureEnablementRequestsRouter } from "@/src/features/feature-enablement-requests/server/router";
import { mixpanelIntegrationRouter } from "@/src/features/mixpanel-integration/mixpanel-integration-router";
import { monitorsRouter } from "@/src/server/api/routers/monitors";
import { organizationApiKeysRouter } from "@/src/features/public-api/server/organizationApiKeyRouter";
import { organizationsRouter } from "@/src/features/organizations/server/organizationRouter";
import { posthogIntegrationRouter } from "@/src/features/posthog-integration/posthog-integration-router";
import { projectApiKeysRouter } from "@/src/features/public-api/server/projectApiKeyRouter";
import { projectsRouter } from "@/src/features/projects/server/projectsRouter";
import { scoreConfigsRouter } from "@/src/server/api/routers/scoreConfigs";
import { scoresRouter } from "@/src/server/api/routers/scores";
import { sessionRouter } from "@/src/server/api/routers/sessions";
import { ssoConfigRouter } from "@/src/ee/features/multi-tenant-sso/server/ssoConfigRouter";
import { userAccountRouter } from "@/src/server/api/routers/userAccount";
import { verifiedDomainRouter } from "@/src/ee/features/verified-domains/server/verifiedDomainRouter";
import { webCalloutsRouter } from "@/src/features/web-callouts/server/router";

// Feature tests build scoped callers. Check their public paths against the
// application router here so those tests can load just the feature they use.
const scopedRouters = {
  accessAuditLog: accessAuditLogRouter,
  aiGateway: aiGatewayRouter,
  automations: automationsRouter,
  credentials: credentialsRouter,
  datasets: datasetRouter,
  evalsV2: evaluatorRouter,
  events: eventsRouter,
  featureEnablementRequests: featureEnablementRequestsRouter,
  mixpanelIntegration: mixpanelIntegrationRouter,
  monitors: monitorsRouter,
  organizationApiKeys: organizationApiKeysRouter,
  organizations: organizationsRouter,
  posthogIntegration: posthogIntegrationRouter,
  projectApiKeys: projectApiKeysRouter,
  projects: projectsRouter,
  scoreConfigs: scoreConfigsRouter,
  scores: scoresRouter,
  sessions: sessionRouter,
  ssoConfig: ssoConfigRouter,
  userAccount: userAccountRouter,
  verifiedDomain: verifiedDomainRouter,
  webCallouts: webCalloutsRouter,
};

it("registers each scoped tRPC procedure at its public path", () => {
  const registered: Record<string, unknown> = appRouter._def.procedures;
  for (const [prefix, router] of Object.entries(scopedRouters)) {
    for (const [name, procedure] of Object.entries(router._def.procedures)) {
      const path = `${prefix}.${name}`;
      expect(registered[path], path).toBe(procedure);
    }
  }
});
