import { api } from "@/src/utils/api";
import { type ReactNode } from "react";

import { GatewayAnalyticsTitleFilters } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsTitleFilters/GatewayAnalyticsTitleFilters";
import { GATEWAY_ANALYTICS_DOCS_URL } from "@/src/features/ai-gateway/constants/gatewayDocsUrls";
import { GATEWAY_GROUPS_ENTITLEMENT } from "@/src/features/ai-gateway/constants/gatewayGroupsEntitlement";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { GatewayApiKeysPage } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/GatewayApiKeysPage";
import { GatewayApiKeysHeaderActions } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/GatewayApiKeysHeaderActions/GatewayApiKeysHeaderActions";
import { GatewayAccessPoliciesHeaderActions } from "@/src/features/ai-gateway/components/GatewayAccessPoliciesHeaderActions/GatewayAccessPoliciesHeaderActions";
import { GatewayModelsPage } from "@/src/features/ai-gateway/components/GatewayModelsPage/GatewayModelsPage";
import { GatewayRateLimitsHeaderActions } from "@/src/features/ai-gateway/components/GatewayRateLimitsHeaderActions/GatewayRateLimitsHeaderActions";
import { GatewayVirtualModelsHeaderActions } from "@/src/features/ai-gateway/components/GatewayVirtualModelsHeaderActions/GatewayVirtualModelsHeaderActions";
import { GatewayProvidersHeaderActions } from "@/src/features/ai-gateway/components/GatewayModelsPage/components/GatewayProvidersHeaderActions/GatewayProvidersHeaderActions";
import { GatewayNotDeployedNotice } from "@/src/features/ai-gateway/components/GatewayNotDeployedNotice/GatewayNotDeployedNotice";
import { GatewayIngestionHeaderAction } from "@/src/features/ai-gateway/components/GatewayOverviewPage/components/GatewayIngestionHeaderAction/GatewayIngestionHeaderAction";
import { buildGatewayOverviewTabs } from "@/src/features/ai-gateway/components/GatewayOverviewPage/fns/buildGatewayOverviewTabs";
import { GatewayOverviewPage } from "@/src/features/ai-gateway/components/GatewayOverviewPage/GatewayOverviewPage";
import { GatewayBudgetsPage } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/GatewayBudgetsPage";
import { GatewayBudgetsHeaderActions } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/components/GatewayBudgetsHeaderActions/GatewayBudgetsHeaderActions";
import { GatewayGuardrailsHeaderActions } from "@/src/features/ai-gateway/components/GatewayGuardrailsHeaderActions/GatewayGuardrailsHeaderActions";
import { GatewayGuardrailsPage } from "@/src/features/ai-gateway/components/GatewayGuardrailsPage/GatewayGuardrailsPage";
import { GatewayMcpHeaderActions } from "@/src/features/ai-gateway/components/GatewayMcpHeaderActions/GatewayMcpHeaderActions";
import { GatewayMcpPage } from "@/src/features/ai-gateway/components/GatewayMcpPage/GatewayMcpPage";
import { buildGatewayMcpTabs } from "@/src/features/ai-gateway/components/GatewayMcpPage/fns/buildGatewayMcpTabs";
import { buildGatewayBudgetsTabs } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/fns/buildGatewayBudgetsTabs";
import { useGatewayBudgetsTab } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useGatewayBudgetsTab";
import { buildGatewayModelsTabs } from "@/src/features/ai-gateway/components/GatewayModelsPage/fns/buildGatewayModelsTabs";
import { useGatewayModelsPageState } from "@/src/features/ai-gateway/components/GatewayModelsPage/hooks/useGatewayModelsPageState";
import { GATEWAY_MCP_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_MODELS_TABS } from "@/src/features/ai-gateway/constants/gatewayModelsTabs";
import { gatewayConnectionsPageSize } from "@/src/features/ai-gateway/constants/gatewayConnectionsPageSize";
import type { PageTabsProps } from "@/src/components/layouts/PageTabs";
import {
  GATEWAY_PAGE_SLUGS,
  type GatewayPageSlug,
} from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { gatewayPageVisibility } from "@/src/features/ai-gateway/fns/gatewayPageAccess";
import { useGatewayMcpPageTab } from "@/src/features/ai-gateway/hooks/useGatewayMcpPageTab";
import { useGatewayOverviewSetupVisit } from "@/src/features/ai-gateway/hooks/useGatewayOverviewSetupVisit";
import { useGatewayOverviewTab } from "@/src/features/ai-gateway/hooks/useGatewayOverviewTab";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useGatewaySetupRequiredReason } from "@/src/features/ai-gateway/hooks/useGatewaySetupRequiredReason";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

type GatewayPageEntry = {
  title: string;
  slug: GatewayPageSlug;
  cmdKKeywords: string[];
  content: ReactNode;
  /** Scrolls the content below the header instead of letting the content manage its own scrolling. */
  scrollable?: boolean;
  tabsProps?: PageTabsProps;
  /** Hides the page title, e.g. while a banner takes its place. */
  hideTitle?: boolean;
  /** Drops the page padding so the content can span the full width; it pads itself. */
  fullBleed?: boolean;
  /** Rendered next to the page title, e.g. filters. */
  actionsLeft?: ReactNode;
  /** Rendered on the right of the page title row. */
  actions?: ReactNode;
  /** Rendered inline in the mobile header instead of folding into an overflow popover. */
  mobileActions?: ReactNode;
  help?: { description: string; href?: string };
  show: boolean;
  /** Set when the page needs the gateway set up first. */
  disabledReason?: string;
};

/** The AI Gateway sub-pages of the current organization, in navigation order. */
export function useGatewayPages(): GatewayPageEntry[] {
  const { organization } = useQueryProjectOrOrganization();
  const access = useGatewaySettingsAccess(organization?.id);
  const disabledReason = useGatewaySetupRequiredReason(organization?.id);
  const canInviteMembers = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organizationMembers:CUD",
  });
  const { activeTab: modelsTab } = useGatewayModelsPageState();
  const mcpTab = useGatewayMcpPageTab();
  const overviewTab = useGatewayOverviewTab(access.showMcp);
  const budgetsTab = useGatewayBudgetsTab(access.canManageGateway);
  const hasGroupsEntitlement = useHasEntitlement(GATEWAY_GROUPS_ENTITLEMENT);
  const overviewSetup = useGatewayOverviewSetupVisit(organization?.id);
  const memberLabelsQuery = api.aiGateway.getAnalyticsLabels.useQuery(
    { orgId: organization?.id ?? "" },
    {
      enabled:
        Boolean(organization) &&
        !access.canManageGateway &&
        access.showApiKeys &&
        access.isIngestionConfigured === true,
    },
  );
  const isModelsPageLoadable =
    Boolean(organization) && access.showModels && !access.showNotDeployedNotice;
  /** Managers also see connections in error, so they count as connections here too. */
  const managerConnectionsQuery =
    api.aiGateway.listConnections.useInfiniteQuery(
      { orgId: organization?.id ?? "", limit: gatewayConnectionsPageSize },
      {
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
        enabled: isModelsPageLoadable && access.canManageGateway,
      },
    );
  const modelConnectionsQuery = api.aiGateway.listModelConnections.useQuery(
    { orgId: organization?.id ?? "" },
    { enabled: isModelsPageLoadable && !access.canManageGateway },
  );

  if (!organization) return [];

  const visible = gatewayPageVisibility(access);
  /** The not-set-up notice carries its own title, so the page title row is dropped. */
  const showsNotSetUpNotice =
    !access.canManageGateway && access.isIngestionConfigured === false;
  /** The first-key placeholder carries its own create and instructions buttons. */
  const showsFirstKeyPlaceholder =
    !access.canManageGateway && memberLabelsQuery.data?.apiKeys.length === 0;
  /** Without a deployed gateway, Overview shows only the not-deployed notice and runs no gateway query. */
  const showsOverviewHeaderControls =
    !overviewSetup.isSetupOpen && !access.showNotDeployedNotice;
  /** Models only lists models of connections, so its tab waits for the first connection. */
  const hasNoConnections = access.canManageGateway
    ? managerConnectionsQuery.data?.pages[0]?.data.length === 0
    : modelConnectionsQuery.data?.length === 0;
  return [
    {
      title: "Overview",
      slug: GATEWAY_PAGE_SLUGS.overview,
      cmdKKeywords: [
        "gateway",
        "overview",
        "setup",
        "analytics",
        "cost",
        "usage",
        "consumption",
        "ingestion",
      ],
      content: (
        <GatewayOverviewPage
          organizationId={organization.id}
          projects={organization.projects}
          isSetupOpen={overviewSetup.isSetupOpen}
          onSetupFinish={overviewSetup.closeSetup}
        />
      ),
      actionsLeft:
        showsOverviewHeaderControls && !showsNotSetUpNotice ? (
          <GatewayAnalyticsTitleFilters
            organizationId={organization.id}
            canManageGateway={access.canManageGateway}
          />
        ) : undefined,
      help: {
        description: access.canManageGateway
          ? "Cost and usage of requests made through the AI Gateway, read from its ingestion project."
          : "Cost and usage of your requests made through the AI Gateway.",
        href: GATEWAY_ANALYTICS_DOCS_URL,
      },
      actions:
        access.canManageGateway && showsOverviewHeaderControls ? (
          <GatewayIngestionHeaderAction
            organizationId={organization.id}
            projects={organization.projects}
          />
        ) : undefined,
      tabsProps:
        access.showMcp &&
        showsOverviewHeaderControls &&
        !showsNotSetUpNotice &&
        access.isRecording !== false
          ? buildGatewayOverviewTabs(organization.id, overviewTab)
          : undefined,
      scrollable: true,
      hideTitle:
        overviewSetup.isSetupOpen ||
        showsNotSetUpNotice ||
        access.showNotDeployedNotice,
      fullBleed: overviewSetup.isSetupOpen,
      show: visible[GATEWAY_PAGE_SLUGS.overview],
    },
    {
      title: "Gateway keys",
      slug: GATEWAY_PAGE_SLUGS.apiKeys,
      cmdKKeywords: ["gateway", "api", "keys", "metadata", "credentials"],
      content: <GatewayApiKeysPage organizationId={organization.id} />,
      actions:
        !access.isSetupStatusPending &&
        (access.canManageGateway || access.isIngestionConfigured !== false) &&
        !showsFirstKeyPlaceholder ? (
          <GatewayApiKeysHeaderActions
            organizationId={organization.id}
            canInvite={access.canManageGateway && canInviteMembers}
          />
        ) : undefined,
      hideTitle: showsNotSetUpNotice,
      show: visible[GATEWAY_PAGE_SLUGS.apiKeys],
      disabledReason,
    },
    {
      title: "Connections & Models",
      slug: GATEWAY_PAGE_SLUGS.models,
      cmdKKeywords: [
        "gateway",
        "models",
        "providers",
        "connections",
        "credentials",
        "openai",
        "anthropic",
        "rate limits",
        "rpm",
      ],
      content: access.showNotDeployedNotice ? (
        <GatewayNotDeployedNotice />
      ) : (
        <GatewayModelsPage organizationId={organization.id} />
      ),
      actions: getModelsPageHeaderActions({
        organizationId: organization.id,
        canManageGateway: access.canManageGateway,
        showNotDeployedNotice: access.showNotDeployedNotice,
        modelsTab,
      }),
      scrollable: modelsTab === GATEWAY_MODELS_TABS.providers,
      tabsProps:
        access.showNotDeployedNotice || showsNotSetUpNotice || hasNoConnections
          ? undefined
          : buildGatewayModelsTabs(
              organization.id,
              modelsTab,
              access.canManageGateway,
            ),
      hideTitle: showsNotSetUpNotice || access.showNotDeployedNotice,
      show: visible[GATEWAY_PAGE_SLUGS.models],
      disabledReason,
    },
    {
      title: "MCP Gateway",
      slug: GATEWAY_PAGE_SLUGS.mcp,
      cmdKKeywords: [
        "gateway",
        "mcp",
        "servers",
        "tools",
        "model context protocol",
      ],
      content: access.showNotDeployedNotice ? (
        <GatewayNotDeployedNotice />
      ) : (
        <GatewayMcpPage organizationId={organization.id} />
      ),
      actions: getMcpPageHeaderActions({
        organizationId: organization.id,
        canManageGateway: access.canManageGateway,
        showNotDeployedNotice: access.showNotDeployedNotice,
        showsNotSetUpNotice,
        mcpTab,
      }),
      mobileActions: getMcpPageHeaderActions({
        organizationId: organization.id,
        canManageGateway: access.canManageGateway,
        showNotDeployedNotice: access.showNotDeployedNotice,
        showsNotSetUpNotice,
        mcpTab,
      }),
      tabsProps:
        access.showNotDeployedNotice || showsNotSetUpNotice
          ? undefined
          : buildGatewayMcpTabs(
              organization.id,
              mcpTab,
              access.canManageGateway,
            ),
      scrollable: mcpTab !== GATEWAY_MCP_TABS.policies,
      hideTitle: showsNotSetUpNotice || access.showNotDeployedNotice,
      show: visible[GATEWAY_PAGE_SLUGS.mcp],
      disabledReason,
    },
    {
      title: "Budgets",
      slug: GATEWAY_PAGE_SLUGS.budgets,
      cmdKKeywords: [
        "gateway",
        "budgets",
        "spend",
        "cost",
        "keys",
        "users",
        "groups",
      ],
      content: access.showNotDeployedNotice ? (
        <GatewayNotDeployedNotice />
      ) : (
        <GatewayBudgetsPage organizationId={organization.id} />
      ),
      help: {
        description: access.canManageGateway
          ? "Spend of requests made through the AI Gateway, in total or per gateway key, user, or group, and the budgets that apply to them."
          : "Spend of your requests made through the AI Gateway, in total or per gateway key, and the budgets of your keys.",
        href: GATEWAY_ANALYTICS_DOCS_URL,
      },
      // Everyone may add budgets to their own keys; the default is for managers only.
      actions:
        !access.showNotDeployedNotice && !showsNotSetUpNotice ? (
          <GatewayBudgetsHeaderActions
            organizationId={organization.id}
            tab={budgetsTab}
          />
        ) : undefined,
      tabsProps:
        access.canManageGateway &&
        !access.showNotDeployedNotice &&
        !showsNotSetUpNotice
          ? buildGatewayBudgetsTabs(
              organization.id,
              budgetsTab,
              hasGroupsEntitlement,
            )
          : undefined,
      scrollable: true,
      hideTitle: showsNotSetUpNotice || access.showNotDeployedNotice,
      show: visible[GATEWAY_PAGE_SLUGS.budgets],
      disabledReason,
    },
    {
      title: "Guardrails",
      slug: GATEWAY_PAGE_SLUGS.guardrails,
      cmdKKeywords: [
        "gateway",
        "guardrails",
        "pii",
        "secrets",
        "block",
        "log",
        "safety",
      ],
      content: access.showNotDeployedNotice ? (
        <GatewayNotDeployedNotice />
      ) : (
        <GatewayGuardrailsPage organizationId={organization.id} />
      ),
      actions:
        access.canManageGateway &&
        !access.showNotDeployedNotice &&
        !showsNotSetUpNotice ? (
          <GatewayGuardrailsHeaderActions organizationId={organization.id} />
        ) : undefined,
      mobileActions:
        access.canManageGateway &&
        !access.showNotDeployedNotice &&
        !showsNotSetUpNotice ? (
          <GatewayGuardrailsHeaderActions organizationId={organization.id} />
        ) : undefined,
      scrollable: true,
      hideTitle: showsNotSetUpNotice || access.showNotDeployedNotice,
      show: visible[GATEWAY_PAGE_SLUGS.guardrails],
      disabledReason,
    },
  ];
}

function getModelsPageHeaderActions({
  organizationId,
  canManageGateway,
  showNotDeployedNotice,
  modelsTab,
}: {
  organizationId: string;
  canManageGateway: boolean;
  showNotDeployedNotice: boolean;
  modelsTab: string;
}) {
  if (!canManageGateway || showNotDeployedNotice) return undefined;
  if (modelsTab === GATEWAY_MODELS_TABS.providers) {
    return <GatewayProvidersHeaderActions organizationId={organizationId} />;
  }
  if (modelsTab === GATEWAY_MODELS_TABS.virtualModels) {
    return (
      <GatewayVirtualModelsHeaderActions organizationId={organizationId} />
    );
  }
  if (modelsTab === GATEWAY_MODELS_TABS.policies) {
    return (
      <GatewayAccessPoliciesHeaderActions
        organizationId={organizationId}
        kind="model"
      />
    );
  }
  if (modelsTab === GATEWAY_MODELS_TABS.rateLimits) {
    return <GatewayRateLimitsHeaderActions organizationId={organizationId} />;
  }
  return undefined;
}

function getMcpPageHeaderActions({
  organizationId,
  canManageGateway,
  showNotDeployedNotice,
  showsNotSetUpNotice,
  mcpTab,
}: {
  organizationId: string;
  canManageGateway: boolean;
  showNotDeployedNotice: boolean;
  showsNotSetUpNotice: boolean;
  mcpTab: string;
}) {
  if (!canManageGateway || showNotDeployedNotice || showsNotSetUpNotice) {
    return undefined;
  }
  if (mcpTab === GATEWAY_MCP_TABS.servers) {
    return (
      <GatewayMcpHeaderActions
        organizationId={organizationId}
        tab={GATEWAY_MCP_TABS.servers}
      />
    );
  }
  if (mcpTab === GATEWAY_MCP_TABS.virtualServers) {
    return (
      <GatewayMcpHeaderActions
        organizationId={organizationId}
        tab={GATEWAY_MCP_TABS.virtualServers}
      />
    );
  }
  if (mcpTab === GATEWAY_MCP_TABS.policies) {
    return (
      <GatewayAccessPoliciesHeaderActions
        organizationId={organizationId}
        kind="mcp"
      />
    );
  }
  return undefined;
}
