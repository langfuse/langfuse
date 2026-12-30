/* eslint-disable @typescript-eslint/no-use-before-define */
import { type ComponentProps } from "react";
import { type FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import Header from "@/src/components/layouts/header";
import { Button } from "@/src/components/ui/button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { ConnectedMembershipInvitesSettingsTable } from "@/src/features/rbac/components/MembershipInvitesSettingsTable/ConnectedMembershipInvitesSettingsTable";
import { ConnectedMembersSettingsTable } from "@/src/features/rbac/components/MembersSettingsTable/ConnectedMembersSettingsTable";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { JSONView } from "@/src/components/ui/CodeJsonViewer";
import { Card } from "@/src/components/ui/card";
import RenameOrganization from "@/src/features/organizations/components/RenameOrganization";
import { DeleteOrganizationDialogController } from "@/src/features/organizations/components/DeleteOrganizationDialogController";
import { SettingsDangerZone } from "@/src/components/SettingsDangerZone";
import { BillingSettings } from "@/src/ee/features/billing/components/BillingSettings";
import { OrganizationUsageBreakdown } from "@/src/features/organization-usage/components/OrganizationUsageBreakdown";
import { useHasEntitlement, usePlan } from "@/src/features/entitlements/hooks";
import { useLock } from "@/src/features/plan-locks/hooks";
import { LockedPage } from "@/src/features/plan-locks/components/LockedPage/LockedPage";
import { SSOSettings } from "@/src/ee/features/sso-settings/components/SSOSettings";
import { GroupsSettings } from "@/src/features/groups/components/GroupsSettings";
import { type CloudConfigSchema, isCloudPlan } from "@langfuse/shared";
import { Building2 } from "@langfuse/icons";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { LlmConnectionEmptyState } from "@/src/features/public-api/components/LlmConnectionEmptyState/LlmConnectionEmptyState";
import { ApiKeyList } from "@/src/features/public-api/components/ApiKeyList";
import AIFeatureSwitch from "@/src/features/organizations/components/AIFeatureSwitch";
import { PublicSharingSettings } from "@/src/ee/features/public-sharing/components/PublicSharingSettings";
import { useIsCloudBillingAvailable } from "@/src/ee/features/billing/utils/isCloudBilling";
import { env } from "@/src/env.mjs";
import { OrgAuditLogsSettingsPage } from "@/src/ee/features/audit-log-viewer/OrgAuditLogsSettingsPage";
import { AuditLogExportSettingsPage } from "@/src/ee/features/audit-log-export/components/AuditLogExportSettingsPage";
import { useV4UpgradeUiFlag } from "@/src/features/v4-migration/useV4UpgradeUiEnabled";
import { OrganizationFeaturePreviewsSettings } from "@/src/features/feature-flags/components/OrganizationFeaturePreviewsSettings";
import useSessionStorage from "@/src/components/useSessionStorage";
import { api } from "@/src/utils/api";
import { ConnectedLLMApiKeySettingsTable } from "@/src/features/public-api/components/LLMApiKeySettingsTable/ConnectedLLMApiKeySettingsTable";
import { OrganizationModelsSettings } from "@/src/features/models/components/OrganizationModelsSettings";
import { OrganizationTopicsSettings } from "@/src/features/organizations/components/OrganizationTopicsSettings";
import { useIngestionLimitsEnabled } from "@/src/features/ingestion-limits/hooks/useIngestionLimitsEnabled";
import { OrgIngestionLimitsSettings } from "@/src/features/ingestion-limits/components/OrgIngestionLimitsSettings";

type OrganizationSettingsPage = {
  title: string;
  slug: string;
  releaseStatus?: ComponentProps<typeof FeatureReleaseStatus>["status"];
  section?: string;
  show?: boolean | (() => boolean);
  cmdKKeywords?: string[];
  hideInNav?: boolean;
  parentSlug?: string;
} & ({ content: React.ReactNode } | { href: string });

export function useOrganizationSettingsPages(): OrganizationSettingsPage[] {
  const { organization } = useQueryProjectOrOrganization();
  const showBillingSettings = useHasEntitlement("cloud-billing");
  const hasAdminApiEntitlement = useHasEntitlement("admin-api");
  const hasOrgApiKeyAccess = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organization:CRUD_apiKeys",
  });
  const adminApiLock = useLock("admin-api", { hasAccess: true });
  const canReadGroups = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "groups:read",
  });
  const showGroups = canReadGroups;
  const hasAuditLogsEntitlement = useHasEntitlement("audit-logs");
  const canManageAuditLogExport = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "orgAuditLogExport:CRUD",
  });
  const canReadSettings = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organizationSettings:read",
  });
  const canUpdateOrganization = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organization:update",
  });
  const canReadOrganizationLlmConnections = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organizationLlmApiKeys:read",
  });
  const canReadOrganizationModels = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organizationModels:read",
  });
  const canReadUsage = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "organizationUsage:read",
  });
  const plan = usePlan();
  const isLangfuseCloud = isCloudPlan(plan) ?? false;
  // On Cloud, plan-gated settings are shown locked rather than hidden.
  const showOrgApiKeySettings =
    (hasAdminApiEntitlement || isLangfuseCloud) && hasOrgApiKeyAccess;
  const isCloudBillingAvailable = useIsCloudBillingAvailable();
  const showV4Migration = useV4UpgradeUiFlag();
  const ingestionLimitsEnabled = useIngestionLimitsEnabled(organization?.id);

  if (!organization) return [];

  const showBillingPage =
    showBillingSettings && isCloudBillingAvailable && canReadSettings;

  return getOrganizationSettingsPages({
    organization,
    showBillingSettings: showBillingPage,
    // The billing page embeds the usage breakdown, so the usage page only
    // covers deployments without one (self-hosted).
    showUsageSettings: canReadUsage && !showBillingPage,
    showIngestionLimits: ingestionLimitsEnabled && canReadUsage,
    showOrgApiKeySettings,
    showGroups,
    showAuditLogs:
      (hasAuditLogsEntitlement || isLangfuseCloud) && canReadSettings,
    // Not gated on the plan: the page shows its own lock, and after a
    // downgrade it is where the export is deleted.
    showAuditLogExport: canManageAuditLogExport,
    adminApiLock: hasAdminApiEntitlement ? null : adminApiLock,
    showSsoSettings: isLangfuseCloud && canReadSettings,
    showV4Migration: showV4Migration && canReadSettings,
    showGeneralSettings: canReadSettings,
    showMembers: canReadSettings,
    showProjects: canReadSettings || organization.projects.length > 0,
    showOrganizationLlmConnections: canReadOrganizationLlmConnections,
    showOrganizationModels: canReadOrganizationModels,
    showFeaturePreviews:
      canUpdateOrganization && organization.id !== env.NEXT_PUBLIC_DEMO_ORG_ID,
  });
}

const getOrganizationSettingsPages = ({
  organization,
  showBillingSettings,
  showUsageSettings,
  showIngestionLimits,
  showOrgApiKeySettings,
  showGroups,
  showAuditLogs,
  showAuditLogExport,
  showSsoSettings,
  showV4Migration,
  showGeneralSettings,
  showMembers,
  showProjects,
  showOrganizationLlmConnections,
  showOrganizationModels,
  showFeaturePreviews,
  adminApiLock,
}: {
  organization: {
    id: string;
    name: string;
    metadata: Record<string, unknown>;
    cloudConfig?: CloudConfigSchema | null;
    projects: Array<{
      id: string;
      name: string;
      deletedAt?: Date | string | null;
    }>;
  };
  showBillingSettings: boolean;
  showUsageSettings: boolean;
  showIngestionLimits: boolean;
  showOrgApiKeySettings: boolean;
  showGroups: boolean;
  showAuditLogs: boolean;
  showAuditLogExport: boolean;
  showSsoSettings: boolean;
  showV4Migration: boolean;
  showGeneralSettings: boolean;
  showMembers: boolean;
  showProjects: boolean;
  showOrganizationLlmConnections: boolean;
  showOrganizationModels: boolean;
  showFeaturePreviews: boolean;
  /** Set when the plan lacks the admin API: the API keys page shows its lock instead. */
  adminApiLock: Omit<ComponentProps<typeof LockedPage>, "id"> | null;
}): OrganizationSettingsPage[] => [
  {
    title: "General",
    slug: "index",
    section: "Organization",
    cmdKKeywords: ["name", "id", "delete", "sharing", "public"],
    content: (
      <div className="flex flex-col gap-6">
        <RenameOrganization />
        <div>
          <Header title="Debug Information" />
          <OrganizationDebugMetadata organization={organization} />
        </div>
        <AIFeatureSwitch />
        <PublicSharingSettings orgId={organization.id} />
        <SettingsDangerZone
          items={[
            {
              title: "Delete this organization",
              description:
                "Once you delete an organization, there is no going back. Please be certain.",
              button: (
                <DeleteOrganizationDialogController>
                  {({ disabled, openDialog }) => {
                    const button = (
                      <Button
                        variant="destructive-secondary"
                        disabled={disabled !== undefined}
                        onClick={openDialog}
                      >
                        Delete Organization
                      </Button>
                    );
                    if (!disabled) return button;
                    return (
                      <DisabledActionTooltip label={disabled.reason}>
                        {button}
                      </DisabledActionTooltip>
                    );
                  }}
                </DeleteOrganizationDialogController>
              ),
            },
          ]}
        />
      </div>
    ),
    show: showGeneralSettings,
  },
  {
    title: "Feature Previews",
    slug: "feature-previews",
    section: "Organization",
    cmdKKeywords: ["feature", "preview", "flags", "beta"],
    content: <OrganizationFeaturePreviewsSettings orgId={organization.id} />,
    show: showFeaturePreviews,
  },
  {
    title: "API Keys",
    slug: "api-keys",
    section: "Organization",
    content: (
      <div className="flex flex-col gap-6">
        {adminApiLock ? (
          <>
            <Header
              title="Organization API Keys"
              help={{
                description: "Learn more about organization API keys",
                href: "https://langfuse.com/docs/administration/scim-and-org-api",
              }}
            />
            <LockedPage id="admin-api" {...adminApiLock} />
          </>
        ) : (
          <ApiKeyList entityId={organization.id} scope="organization" />
        )}
      </div>
    ),
    show: showOrgApiKeySettings,
  },
  {
    title: "LLM Connections",
    slug: "llm-connections",
    section: "Organization",
    cmdKKeywords: ["llm", "models", "providers", "credentials"],
    content: (
      <div>
        <ConnectedLLMApiKeySettingsTable
          owner={{
            scope: "organization",
            organizationId: organization.id,
          }}
          toolbarContent={
            <div className="flex items-center gap-1">
              <Header title="Organization LLM Connections" className="mb-0!" />
              <InfoHint
                label="About organization connections"
                content="Connections are available to all current and future projects. Project connections with the same provider take precedence."
              />
            </div>
          }
          emptyState={
            <LlmConnectionEmptyState
              icon={Building2}
              title="No organization connections"
              description={`Organization connections are shared with every project in ${organization.name}.`}
            />
          }
        />
      </div>
    ),
    show: showOrganizationLlmConnections,
  },
  {
    title: "Models",
    slug: "models",
    section: "Organization",
    cmdKKeywords: ["models", "pricing", "prices", "tokenizer"],
    content: <OrganizationModelsSettings organizationId={organization.id} />,
    show: showOrganizationModels,
  },
  {
    title: "Topics",
    slug: "topics",
    releaseStatus: "beta",
    section: "Organization",
    cmdKKeywords: ["models", "embeddings", "sampling", "filters"],
    content: <OrganizationTopicsSettings orgId={organization.id} />,
    show: showOrganizationLlmConnections,
  },
  {
    title: "Members",
    slug: "members",
    section: "Organization",
    cmdKKeywords: ["invite", "user", "rbac"],
    content: <OrganizationMembersSettings orgId={organization.id} />,
    show: showMembers,
  },
  {
    title: "Groups",
    slug: "groups",
    section: "Organization",
    cmdKKeywords: ["scim", "groups", "okta", "entra", "azure", "idp"],
    content: <GroupsSettings orgId={organization.id} />,
    show: showGroups,
  },
  {
    title: "Audit Logs",
    slug: "audit-logs",
    section: "Organization",
    cmdKKeywords: ["audit", "logs", "history", "changes"],
    content: <OrgAuditLogsSettingsPage orgId={organization.id} />,
    show: showAuditLogs,
  },
  {
    // Opened from the audit logs page and from the command menu.
    title: "Scheduled audit log export",
    slug: "audit-log-export",
    section: "Organization",
    hideInNav: true,
    parentSlug: "audit-logs",
    cmdKKeywords: ["audit", "logs", "export", "siem", "s3", "blob", "storage"],
    content: (
      <AuditLogExportSettingsPage
        orgId={organization.id}
        showAuditLogsLink={showAuditLogs}
      />
    ),
    show: showAuditLogExport,
  },
  {
    title: "Usage",
    slug: "usage",
    section: "Organization",
    cmdKKeywords: ["usage", "units", "traces", "observations", "scores"],
    content: (
      <div>
        <Header title="Usage" />
        <OrganizationUsageBreakdown orgId={organization.id} />
      </div>
    ),
    show: showUsageSettings,
  },
  {
    title: "Ingestion limits",
    slug: "ingestion-limits",
    section: "Organization",
    cmdKKeywords: ["ingestion", "limits", "caps", "quota", "billable", "units"],
    content: <OrgIngestionLimitsSettings orgId={organization.id} />,
    show: showIngestionLimits,
  },
  {
    title: "Billing",
    slug: "billing",
    section: "Organization",
    cmdKKeywords: ["payment", "subscription", "plan", "invoice"],
    content: <BillingSettings />,
    show: showBillingSettings,
  },
  {
    title: "SSO",
    slug: "sso",
    section: "Organization",
    cmdKKeywords: [
      "sso",
      "login",
      "auth",
      "okta",
      "saml",
      "azure",
      "domain",
      "dns",
      "txt",
      "verify",
    ],
    content: <SSOSettings orgId={organization.id} />,
    show: showSsoSettings,
  },
  {
    title: "Projects",
    slug: "projects",
    section: "Organization",
    href: `/organization/${organization.id}`,
    show: showProjects,
  },
  {
    title: "V4 migration",
    slug: "v4-migration",
    section: "Organization",
    href: "/v4-migration",
    show: showV4Migration,
  },
];

type DebugMetadataOrganization = Parameters<
  typeof getOrganizationSettingsPages
>[0]["organization"];

const INSTANCE_ID_FALLBACKS = {
  "telemetry-disabled": "Telemetry is disabled",
  "not-assigned": "Assigned after the first telemetry run",
};

function OrganizationDebugMetadata({
  organization,
}: {
  organization: DebugMetadataOrganization;
}) {
  const isSelfHosted = !env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  const instanceIdQuery = api.telemetry.instanceId.useQuery(
    { orgId: organization.id },
    {
      enabled: isSelfHosted,
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      throwOnError: false,
      meta: { silentAllErrors: true },
    },
  );
  // Omitted while loading or on error; a readable reason replaces the id when telemetry cannot provide one.
  const instanceIdResult = instanceIdQuery.data;
  const instanceId =
    instanceIdResult?.status === "available"
      ? instanceIdResult.instanceId
      : instanceIdResult && INSTANCE_ID_FALLBACKS[instanceIdResult.status];

  return (
    <Card className="mb-4 p-3">
      <JSONView
        title="Metadata"
        json={{
          name: organization.name,
          id: organization.id,
          ...organization.metadata,
          ...(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION && {
            cloudRegion: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
          }),
          ...(organization.cloudConfig?.clickhouse?.organizationId && {
            clickhouseOrganizationId:
              organization.cloudConfig.clickhouse.organizationId,
          }),
          ...(instanceId && { instanceId }),
        }}
        borderless
      />
    </Card>
  );
}

function OrganizationMembersSettings({ orgId }: { orgId: string }) {
  const [invitesPagination, setInvitesPagination] = useSessionStorage(
    `orgInvites_${orgId}_pagination`,
    { pageIndex: 0, pageSize: 10 },
  );

  const hasViewAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationMembers:read",
  });

  const membershipInvites = api.members.allInvitesFromOrg.useQuery(
    {
      orgId,
      page: invitesPagination.pageIndex,
      limit: invitesPagination.pageSize,
    },
    { enabled: hasViewAccess },
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Header title="Organization Members" />
        <ConnectedMembersSettingsTable orgId={orgId} />
      </div>
      {hasViewAccess && (
        <div
          className={
            membershipInvites.data?.totalCount === 0 ? "hidden" : undefined
          }
        >
          <Header title="Membership Invites" />
          <ConnectedMembershipInvitesSettingsTable
            orgId={orgId}
            query={membershipInvites}
            paginationState={invitesPagination}
            setPaginationState={setInvitesPagination}
          />
        </div>
      )}
    </div>
  );
}
