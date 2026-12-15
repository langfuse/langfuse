import { useRouter } from "next/router";
import type { ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayMcpServerFormDialog } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerFormDialog/GatewayMcpServerFormDialog";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import {
  buildDefaultGatewayMcpServerFormValues,
  type GatewayMcpServerFormValues,
} from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";

const DEFAULT_FORM_VALUES = buildDefaultGatewayMcpServerFormValues();

export type GatewayMcpServerDialogControllerProps = {
  organizationId: string;
  gatewayBaseUrl?: string;
  children: (control: { openDialog: () => void }) => ReactNode;
};

/** Manages the "Add MCP server" dialog and navigates to the new server on creation. */
export function GatewayMcpServerDialogController({
  organizationId,
  gatewayBaseUrl,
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

  const resetMutation = () => {
    if (createMutation.status !== "idle") createMutation.reset();
  };

  return (
    <DialogController
      onBeforeClose={() => !createMutation.isPending}
      onDismiss={resetMutation}
      renderDialog={({ closeDialog }) => {
        const handleSubmit = async (values: GatewayMcpServerFormValues) => {
          try {
            const isApiKeyAuth = values.authType !== "NONE";
            const trimmedPrefix = values.authHeaderPrefix.trim();
            const created = await createMutation.mutateAsync({
              orgId: organizationId,
              name: values.name.trim(),
              url: values.url.trim(),
              authType: values.authType,
              ...(isApiKeyAuth
                ? {
                    authHeaderName: values.authHeaderName.trim(),
                    authHeaderPrefix: trimmedPrefix || null,
                  }
                : {}),
              ...(values.authType === "API_KEY_SHARED"
                ? { authHeaderValue: values.authHeaderValue.trim() }
                : {}),
              disabledCapabilities: values.disabledCapabilities,
            });
            await invalidateMcpServers({ updatedServerId: created.id });
            closeDialog();
            resetMutation();
            await router.push(
              buildGatewayMcpServerPath(organizationId, created.id),
            );
          } catch (error) {
            reportNonTrpcError(error, "ai-gateway-mcp-servers");
          }
        };

        return (
          <GatewayMcpServerFormDialog
            gatewayBaseUrl={resolvedGatewayBaseUrl}
            initialValues={DEFAULT_FORM_VALUES}
            isSubmitting={createMutation.isPending}
            errorMessage={
              createMutation.isError
                ? (createMutation.error?.message ?? "Try again.")
                : null
            }
            onSubmit={handleSubmit}
          />
        );
      }}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}
