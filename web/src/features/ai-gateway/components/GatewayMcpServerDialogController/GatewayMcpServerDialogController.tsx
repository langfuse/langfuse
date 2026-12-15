import { useRouter } from "next/router";
import type { ReactNode } from "react";

import { env } from "@/src/env.mjs";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GatewayMcpServerFormDialog } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerFormDialog/GatewayMcpServerFormDialog";
import { GATEWAY_MCP_OAUTH_CALLBACK_PATH } from "@/src/features/ai-gateway/constants/gatewayMcpServers";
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
  oauthCallbackUrl?: string;
  children: (control: { openDialog: () => void }) => ReactNode;
};

/** Manages the "Add MCP server" dialog and navigates to the new server on creation. */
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
            const isApiKeyAuth =
              values.authType === "API_KEY_SHARED" ||
              values.authType === "API_KEY_USER";
            const trimmedPrefix = values.authHeaderPrefix.trim();
            const trimmedScopes = values.oauthScopes.trim();
            const trimmedTokenUrl = values.oauthTokenUrl.trim();
            const trimmedClientSecret = values.oauthClientSecret.trim();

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
              ...(values.authType === "OAUTH_USER"
                ? {
                    oauthRegistrationMode: values.oauthRegistrationMode,
                    ...(values.oauthRegistrationMode === "static"
                      ? {
                          oauthClientId: values.oauthClientId.trim(),
                          ...(trimmedClientSecret.length > 0
                            ? { oauthClientSecret: trimmedClientSecret }
                            : {}),
                        }
                      : {}),
                    oauthScopes: trimmedScopes || null,
                  }
                : {}),
              ...(values.authType === "OAUTH_CLIENT_CREDENTIALS"
                ? {
                    oauthClientId: values.oauthClientId.trim(),
                    oauthClientSecret: trimmedClientSecret,
                    oauthTokenUrl: trimmedTokenUrl || null,
                    oauthScopes: trimmedScopes || null,
                  }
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
            oauthCallbackUrl={resolvedOAuthCallbackUrl}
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
