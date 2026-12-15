import { useMemo } from "react";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import Header from "@/src/components/layouts/header";
import { Card } from "@/src/components/ui/card";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api } from "@/src/utils/api";
import { HaloModelConfigForm } from "./HaloModelConfigForm";

export function OrganizationHaloModelConfigCard({
  organizationId,
}: {
  organizationId: string;
}) {
  const utils = api.useUtils();
  const canEdit = useHasOrganizationAccess({
    organizationId,
    scope: "organization:update",
  });
  const query = api.inAppAgent.modelConfig.getOrganization.useQuery(
    { orgId: organizationId },
    { enabled: Boolean(organizationId) },
  );

  const testMutation = api.inAppAgent.modelConfig.testOrganization.useMutation({
    onSuccess: () => {
      showSuccessToast({
        operation: "inAppAgent.modelConfig.testOrganization",
        title: "Halo model test succeeded",
        description: "The LLM connection responded to streaming and tools.",
      });
    },
    onError: (error) => {
      showErrorToast("Halo model test failed", error.message, {
        operation: "inAppAgent.modelConfig.testOrganization",
        errorOrigin: "backend",
        errorCategory: "user_input",
      });
    },
  });

  const upsertMutation =
    api.inAppAgent.modelConfig.upsertOrganization.useMutation({
      onSuccess: async () => {
        showSuccessToast({
          operation: "inAppAgent.modelConfig.upsertOrganization",
          title: "Organization Halo default saved",
          description:
            "Projects without a project override will now use this connection for Halo.",
        });
        await Promise.all([
          utils.inAppAgent.modelConfig.getOrganization.invalidate({
            orgId: organizationId,
          }),
          utils.inAppAgent.modelConfig.getProject.invalidate(),
          utils.inAppAgent.availability.invalidate(),
        ]);
      },
      onError: (error) => {
        showErrorToast("Failed to save Halo model", error.message, {
          operation: "inAppAgent.modelConfig.upsertOrganization",
          errorOrigin: "backend",
          errorCategory: "user_input",
        });
      },
    });

  const deleteMutation =
    api.inAppAgent.modelConfig.deleteOrganization.useMutation({
      onSuccess: async () => {
        showSuccessToast({
          operation: "inAppAgent.modelConfig.deleteOrganization",
          title: "Organization Halo default cleared",
          description:
            "Projects without an override will fall back to organization AI features if enabled.",
        });
        await Promise.all([
          utils.inAppAgent.modelConfig.getOrganization.invalidate({
            orgId: organizationId,
          }),
          utils.inAppAgent.modelConfig.getProject.invalidate(),
          utils.inAppAgent.availability.invalidate(),
        ]);
      },
      onError: (error) => {
        showErrorToast("Failed to clear Halo default", error.message, {
          operation: "inAppAgent.modelConfig.deleteOrganization",
          errorOrigin: "backend",
          errorCategory: "internal",
        });
      },
    });

  const data = query.data;
  const isBlocked = Boolean(
    data?.config?.blockedAt || (data?.config && !data.config.llmApiKeyId),
  );

  const statusSummary = useMemo(() => {
    if (!data) {
      return null;
    }
    const {
      config,
      aiFeaturesEnabled,
      instanceModelConfigured,
      instanceModel,
    } = data;

    if (config && isBlocked) {
      return <Badge color="error" text="Organization default blocked" />;
    }
    if (config) {
      return (
        <>
          <Badge color="filled" text="Organization default" />
          <span className="font-bold">
            {config.provider} / {config.model}
          </span>
          {config.smallModel ? (
            <span className="text-muted-foreground">
              (titles: {config.smallModel})
            </span>
          ) : null}
        </>
      );
    }
    if (aiFeaturesEnabled && instanceModelConfigured) {
      return (
        <>
          <Badge color="outline" text="Managed model" />
          <span className="text-muted-foreground">
            Using instance model
            {instanceModel
              ? ` (${instanceModel.provider} / ${instanceModel.model})`
              : ""}
          </span>
        </>
      );
    }
    return (
      <>
        <Badge color="outline" text="Not configured" />
        <span className="text-muted-foreground">
          Select an organization LLM connection to enable Halo across all
          projects, even when managed AI features are off.
        </span>
      </>
    );
  }, [data, isBlocked]);

  if (query.isPending || !data) {
    return (
      <div className="flex flex-col gap-3">
        <Header title="Halo model" />
        <Card className="p-4">
          <p className="text-muted-foreground text-sm">
            Loading Halo model configuration...
          </p>
        </Card>
      </div>
    );
  }

  const { config, availableConnections } = data;
  const formResetKey = `${config?.llmApiKeyId ?? ""}:${config?.model ?? ""}:${config?.smallModel ?? ""}`;

  return (
    <HaloModelConfigForm
      key={formResetKey}
      title="Halo model"
      description="Configure an organization-wide default LLM connection for Langfuse Halo. Selecting a connection enables Halo for this organization regardless of the AI features toggle."
      emptyConnectionsHint="Add an organization LLM connection below first, then select it here as the organization default for Halo."
      scopeHint="Only organization-level LLM connections can be selected as the organization default."
      canEdit={canEdit}
      connections={availableConnections}
      initialConnectionId={config?.llmApiKeyId ?? ""}
      initialModel={config?.model ?? ""}
      initialSmallModel={config?.smallModel ?? ""}
      hasSavedConfig={Boolean(config)}
      clearLabel="Clear default"
      blockedBanner={
        isBlocked && config
          ? {
              title: "Organization Halo default is blocked",
              message:
                config.blockMessage ??
                "The configured organization LLM connection is unavailable. Select a new connection or clear the organization default.",
            }
          : null
      }
      statusSummary={statusSummary}
      isTesting={testMutation.isPending}
      isSaving={upsertMutation.isPending}
      isClearing={deleteMutation.isPending}
      onTest={async (payload) => {
        await testMutation.mutateAsync({ orgId: organizationId, ...payload });
      }}
      onSave={async (payload) => {
        await upsertMutation.mutateAsync({ orgId: organizationId, ...payload });
      }}
      onClear={async () => {
        await deleteMutation.mutateAsync({ orgId: organizationId });
      }}
    />
  );
}
