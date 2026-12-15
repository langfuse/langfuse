import { useMemo } from "react";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import Header from "@/src/components/layouts/header";
import { Card } from "@/src/components/ui/card";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { HaloModelConfigForm } from "./HaloModelConfigForm";

export function ProjectHaloModelConfigCard({
  projectId,
}: {
  projectId: string;
}) {
  const utils = api.useUtils();
  const canEdit = useHasProjectAccess({
    projectId,
    scope: "llmApiKeys:create",
  });
  const query = api.inAppAgent.modelConfig.getProject.useQuery(
    { projectId },
    { enabled: Boolean(projectId) },
  );

  const testMutation = api.inAppAgent.modelConfig.testProject.useMutation({
    onSuccess: () => {
      showSuccessToast({
        operation: "inAppAgent.modelConfig.testProject",
        title: "Halo model test succeeded",
        description: "The LLM connection responded to streaming and tools.",
      });
    },
    onError: (error) => {
      showErrorToast("Halo model test failed", error.message, {
        operation: "inAppAgent.modelConfig.testProject",
        errorOrigin: "backend",
        errorCategory: "user_input",
      });
    },
  });

  const upsertMutation = api.inAppAgent.modelConfig.upsertProject.useMutation({
    onSuccess: async () => {
      showSuccessToast({
        operation: "inAppAgent.modelConfig.upsertProject",
        title: "Project Halo override saved",
        description: "This project will now use the selected model for Halo.",
      });
      await Promise.all([
        utils.inAppAgent.modelConfig.getProject.invalidate({ projectId }),
        utils.inAppAgent.availability.invalidate({ projectId }),
      ]);
    },
    onError: (error) => {
      showErrorToast("Failed to save Halo model", error.message, {
        operation: "inAppAgent.modelConfig.upsertProject",
        errorOrigin: "backend",
        errorCategory: "user_input",
      });
    },
  });

  const deleteMutation = api.inAppAgent.modelConfig.deleteProject.useMutation({
    onSuccess: async () => {
      showSuccessToast({
        operation: "inAppAgent.modelConfig.deleteProject",
        title: "Project Halo override removed",
        description:
          "This project now inherits the organization Halo configuration.",
      });
      await Promise.all([
        utils.inAppAgent.modelConfig.getProject.invalidate({ projectId }),
        utils.inAppAgent.availability.invalidate({ projectId }),
      ]);
    },
    onError: (error) => {
      showErrorToast("Failed to remove project override", error.message, {
        operation: "inAppAgent.modelConfig.deleteProject",
        errorOrigin: "backend",
        errorCategory: "internal",
      });
    },
  });

  const data = query.data;
  const blockedBanner = useMemo(() => {
    const effective = data?.effective;
    if (
      effective &&
      !effective.available &&
      (effective.reason === "project_config_blocked" ||
        effective.reason === "organization_config_blocked")
    ) {
      return {
        title:
          effective.blockedScope === "project"
            ? "Project Halo override is blocked"
            : "Organization Halo default is blocked",
        message:
          effective.blockMessage ??
          "The configured LLM connection for Halo is unavailable.",
      };
    }
    return null;
  }, [data]);

  const statusSummary = useMemo(() => {
    if (!data) {
      return null;
    }
    const { effective, organizationConfig } = data;
    if (effective?.available && effective.configScope === "project") {
      return (
        <>
          <Badge color="filled" text="Project override" />
          <span className="font-bold">
            {effective.provider} / {effective.model}
          </span>
          <span className="text-muted-foreground">
            (
            {effective.connectionScope === "project"
              ? "project connection"
              : "organization connection"}
            )
          </span>
        </>
      );
    }
    if (effective?.available && effective.configScope === "organization") {
      return (
        <>
          <Badge color="outline" text="Inherited from organization" />
          <span className="font-bold">
            {effective.provider} / {effective.model}
          </span>
        </>
      );
    }
    if (effective?.available) {
      return (
        <>
          <Badge color="outline" text="Inherited (managed model)" />
          <span className="text-muted-foreground">
            {effective.provider} / {effective.model}
          </span>
        </>
      );
    }
    if (blockedBanner) {
      return <Badge color="error" text={blockedBanner.title} />;
    }
    if (organizationConfig) {
      return (
        <>
          <Badge color="outline" text="Inherited from organization" />
          <span className="text-muted-foreground">
            {organizationConfig.provider} / {organizationConfig.model}
          </span>
        </>
      );
    }
    return (
      <>
        <Badge color="outline" text="Inheriting organization setting" />
        <span className="text-muted-foreground">
          Halo is currently unavailable until AI features are enabled or a Halo
          LLM connection is selected.
        </span>
      </>
    );
  }, [data, blockedBanner]);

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

  const { projectConfig, availableConnections } = data;
  const formResetKey = `${projectConfig?.llmApiKeyId ?? ""}:${projectConfig?.model ?? ""}:${projectConfig?.smallModel ?? ""}`;

  return (
    <HaloModelConfigForm
      key={formResetKey}
      title="Halo model"
      description="By default, this project inherits the organization Halo setting. You can optionally override it with one of this project's LLM connections or a parent organization LLM connection."
      emptyConnectionsHint="Add a project LLM connection below (or an organization LLM connection in organization settings) to configure a project override for Halo."
      scopeHint="Only this project's connections and its parent organization's connections are available."
      canEdit={canEdit}
      connections={availableConnections}
      initialConnectionId={projectConfig?.llmApiKeyId ?? ""}
      initialModel={projectConfig?.model ?? ""}
      initialSmallModel={projectConfig?.smallModel ?? ""}
      hasSavedConfig={Boolean(projectConfig)}
      clearLabel="Use inherited default"
      blockedBanner={blockedBanner}
      statusSummary={statusSummary}
      isTesting={testMutation.isPending}
      isSaving={upsertMutation.isPending}
      isClearing={deleteMutation.isPending}
      onTest={async (payload) => {
        await testMutation.mutateAsync({ projectId, ...payload });
      }}
      onSave={async (payload) => {
        await upsertMutation.mutateAsync({ projectId, ...payload });
      }}
      onClear={async () => {
        await deleteMutation.mutateAsync({ projectId });
      }}
    />
  );
}
