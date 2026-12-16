import { useState, type ReactNode } from "react";
import { useRouter } from "next/router";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { env } from "@/src/env.mjs";
import { GatewayMcpServerFormDialog } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerFormDialog/GatewayMcpServerFormDialog";
import {
  GatewayMcpServerTemplateGallery,
  type GatewayMcpServerTemplateGalleryTab,
} from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerTemplateGallery/GatewayMcpServerTemplateGallery";
import type { GatewayMcpServerTemplate } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { GATEWAY_MCP_OAUTH_CALLBACK_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { toGatewayMcpServerTemplateFormValues } from "@/src/features/ai-gateway/fns/toGatewayMcpServerTemplateFormValues";
import {
  type GatewayMcpServerFormValues,
  toGatewayMcpAuthInput,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const CUSTOM_SERVER_DESCRIPTION =
  "Connect a remote Streamable HTTP MCP server through the AI Gateway.";

type TemplateSelection =
  | { kind: "template"; template: GatewayMcpServerTemplate }
  | { kind: "custom" };

export type GatewayMcpServerDialogControllerProps = {
  organizationId: string;
  gatewayBaseUrl?: string;
  oauthCallbackUrl?: string;
  children: (control: { openDialog: () => void }) => ReactNode;
};

/** Manages the two-step "Add MCP server" dialog (template gallery -> prefilled form). */
export function GatewayMcpServerDialogController({
  organizationId,
  gatewayBaseUrl,
  oauthCallbackUrl,
  children,
}: GatewayMcpServerDialogControllerProps) {
  const router = useRouter();
  const invalidateMcpServers = useInvalidateGatewayMcpServers(organizationId);
  const createMutation = api.aiGateway.mcp.create.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  const resolvedGatewayBaseUrl =
    gatewayBaseUrl ??
    (typeof window !== "undefined"
      ? getGatewayBaseUrl(new URL(window.location.origin))
      : "https://gateway.cloud.langfuse.com/v1");
  const resolvedOAuthCallbackUrl =
    oauthCallbackUrl ??
    (typeof window !== "undefined"
      ? `${window.location.origin}${(env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "")}${GATEWAY_MCP_OAUTH_CALLBACK_PATH}`
      : undefined);

  const clearMutationError = () => {
    if (createMutation.isError) createMutation.reset();
  };

  const resetMutationOnDismiss = () => {
    if (!createMutation.isPending && createMutation.status !== "idle") {
      createMutation.reset();
    }
  };

  return (
    <DialogController
      onBeforeClose={() => !createMutation.isPending}
      onDismiss={resetMutationOnDismiss}
      renderDialog={({ closeDialog }) => {
        const handleSubmit = async (values: GatewayMcpServerFormValues) => {
          if (createMutation.isPending) return;
          try {
            const created = await createMutation.mutateAsync({
              orgId: organizationId,
              name: values.name.trim(),
              url: values.url.trim(),
              auth: toGatewayMcpAuthInput(values),
              disabledCapabilities: values.disabledCapabilities,
            });
            await invalidateMcpServers({ updatedServerId: created.id });
            closeDialog();
            createMutation.reset();
            await router.push(
              buildGatewayMcpServerPath(organizationId, created.id),
            );
          } catch (error) {
            reportNonTrpcError(error, "ai-gateway-mcp-servers");
          }
        };

        return (
          <McpServerDialogContent
            gatewayBaseUrl={resolvedGatewayBaseUrl}
            oauthCallbackUrl={resolvedOAuthCallbackUrl}
            isSubmitting={createMutation.isPending}
            errorMessage={
              createMutation.isError
                ? (createMutation.error?.message ?? "Try again.")
                : null
            }
            onClearError={clearMutationError}
            onCancel={closeDialog}
            onSubmit={handleSubmit}
          />
        );
      }}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

type McpServerDialogContentProps = {
  gatewayBaseUrl: string;
  oauthCallbackUrl?: string;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClearError: () => void;
  onCancel: () => void;
  onSubmit: (values: GatewayMcpServerFormValues) => void;
};

function McpServerDialogContent({
  gatewayBaseUrl,
  oauthCallbackUrl,
  isSubmitting,
  errorMessage,
  onClearError,
  onCancel,
  onSubmit,
}: McpServerDialogContentProps) {
  const [selection, setSelection] = useState<TemplateSelection | null>(null);
  const [activeTab, setActiveTab] =
    useState<GatewayMcpServerTemplateGalleryTab>("all");
  const [search, setSearch] = useState("");

  const handleSelectTemplate = (template: GatewayMcpServerTemplate) => {
    onClearError();
    setSelection({ kind: "template", template });
  };

  const handleSelectCustom = () => {
    onClearError();
    setSelection({ kind: "custom" });
  };

  const handleBack = () => {
    if (isSubmitting) return;
    onClearError();
    setSelection(null);
  };

  const dialogHeader = getDialogHeader(selection);

  return (
    <Dialog
      title={dialogHeader.title}
      description={dialogHeader.description}
      icon={dialogHeader.icon}
      size="lg"
      closeOnInteractionOutside={selection === null}
      noCapture={selection !== null}
      back={
        selection !== null && !isSubmitting
          ? { onClick: handleBack, label: "Back to MCP server templates" }
          : undefined
      }
    >
      {selection === null ? (
        <GatewayMcpServerTemplateGallery
          activeTab={activeTab}
          onActiveTabChange={setActiveTab}
          search={search}
          onSearchChange={setSearch}
          onSelectTemplate={handleSelectTemplate}
          onSelectCustom={handleSelectCustom}
        />
      ) : (
        <GatewayMcpServerFormDialog
          key={selection.kind === "template" ? selection.template.id : "custom"}
          gatewayBaseUrl={gatewayBaseUrl}
          oauthCallbackUrl={oauthCallbackUrl}
          initialValues={toGatewayMcpServerTemplateFormValues(
            selection.kind === "template" ? selection.template : null,
          )}
          setupNote={
            selection.kind === "template"
              ? selection.template.setupNote
              : undefined
          }
          docsUrl={
            selection.kind === "template"
              ? selection.template.docsUrl
              : undefined
          }
          isSubmitting={isSubmitting}
          errorMessage={errorMessage}
          onCancel={onCancel}
          onSubmit={onSubmit}
        />
      )}
    </Dialog>
  );
}

function getDialogHeader(selection: TemplateSelection | null) {
  if (selection === null) {
    return {
      title: "Add MCP server",
      description: undefined,
      icon: undefined,
    };
  }
  if (selection.kind === "custom") {
    return {
      title: "Custom MCP server",
      description: CUSTOM_SERVER_DESCRIPTION,
      icon: undefined,
    };
  }
  return {
    title: selection.template.name,
    description: selection.template.description,
    icon: selection.template.icon,
  };
}
