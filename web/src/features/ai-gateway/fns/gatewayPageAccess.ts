/* eslint-disable @repo/export-rules */
import { env } from "@/src/env.mjs";
import {
  GATEWAY_PAGE_SLUGS,
  type GatewayPageSlug,
} from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { canReadGatewayModels } from "@/src/features/ai-gateway/fns/canReadGatewayModels";
import { isGatewayMcpEnabled } from "@/src/features/ai-gateway/fns/isGatewayMcpEnabled";

/** Which AI Gateway pages a member sees in an organization. */
export function gatewayPageAccess({
  organizationId,
  isAiGatewayEnabled,
  aiGatewayDeployed,
  canManageGateway,
  canReadGateway,
  canInvokeGateway,
}: {
  organizationId: string | undefined;
  isAiGatewayEnabled: boolean;
  aiGatewayDeployed: boolean | undefined;
  canManageGateway: boolean;
  canReadGateway: boolean;
  canInvokeGateway: boolean;
}) {
  const canRead =
    organizationId !== undefined &&
    canReadGatewayModels({
      organizationId,
      demoOrganizationId: env.NEXT_PUBLIC_DEMO_ORG_ID,
      canReadGateway,
      canManageGateway,
    });
  const isMcpEnabled = isGatewayMcpEnabled({
    nodeEnv: process.env.NODE_ENV,
    cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
    previewPrUrl: env.NEXT_PUBLIC_PREVIEW_PR_URL,
  });

  return {
    /** Self-hosted without a gateway: managers get a pointer to the docs. */
    showNotDeployedNotice: aiGatewayDeployed === false && canManageGateway,
    showManagement: isAiGatewayEnabled && canManageGateway,
    /** Members manage their own gateway keys; managers see every key. */
    showApiKeys: isAiGatewayEnabled && canInvokeGateway,
    showModels: isAiGatewayEnabled && canRead,
    showMcp:
      isAiGatewayEnabled && isMcpEnabled && (canRead || canManageGateway),
    showGuardrails: isAiGatewayEnabled && (canRead || canManageGateway),
  };
}

/** Which AI Gateway sub-pages are visible, keyed by slug. */
export function gatewayPageVisibility(
  access: ReturnType<typeof gatewayPageAccess>,
): Record<GatewayPageSlug, boolean> {
  /** Key owners who do not manage the gateway see analytics of their own usage. */
  const showOwnUsageAnalytics = access.showApiKeys && !access.showManagement;
  const showSetup = access.showManagement || access.showNotDeployedNotice;
  return {
    [GATEWAY_PAGE_SLUGS.overview]: showSetup || showOwnUsageAnalytics,
    [GATEWAY_PAGE_SLUGS.models]: access.showModels || showSetup,
    [GATEWAY_PAGE_SLUGS.mcp]: access.showMcp,
    [GATEWAY_PAGE_SLUGS.budgets]: access.showApiKeys,
    [GATEWAY_PAGE_SLUGS.guardrails]: access.showGuardrails,
    [GATEWAY_PAGE_SLUGS.apiKeys]: access.showApiKeys,
  };
}
