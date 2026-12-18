import { useRouter } from "next/router";
import { useEffect, useState } from "react";

import Page from "@/src/components/layouts/Page";
import {
  GatewayMcpVirtualServerForm,
  type GatewayMcpVirtualServerFormDraft,
  type GatewayMcpVirtualServerFormSubmitValues,
} from "@/src/features/ai-gateway/components/GatewayMcpVirtualServerForm/GatewayMcpVirtualServerForm";
import { getGatewayMcpOAuthErrorMessage } from "@/src/features/ai-gateway/constants/gatewayMcpOAuthErrors";
import { GATEWAY_MCP_TABS } from "@/src/features/ai-gateway/constants/gatewayMcpTabs";
import { GATEWAY_PAGE_SLUGS } from "@/src/features/ai-gateway/constants/gatewayPageSlugs";
import { buildGatewayMcpServerPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpServerPath";
import { buildGatewayMcpVirtualServerNewPath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayMcpVirtualServerNewPath";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { getGatewayBaseUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/getGatewayBaseUrl";
import { startGatewayMcpOAuth } from "@/src/features/ai-gateway/fns/gatewayUrls/startGatewayMcpOAuth";
import { useGatewaySettingsAccess } from "@/src/features/ai-gateway/hooks/useGatewaySettingsAccess";
import { useInvalidateGatewayMcpServers } from "@/src/features/ai-gateway/hooks/useInvalidateGatewayMcpServers";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { stripBasePath } from "@/src/utils/redirect";

const EMPTY_DRAFT: GatewayMcpVirtualServerFormDraft = {
  name: "",
  instructions: "",
  sources: [],
};

function getDraftStorageKey(organizationId: string): string {
  return `lf:ai-gateway:virtual-mcp-draft:${organizationId}`;
}

function readStoredDraft(
  organizationId: string,
): GatewayMcpVirtualServerFormDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(
      getDraftStorageKey(organizationId),
    );
    if (!raw) return null;
    window.sessionStorage.removeItem(getDraftStorageKey(organizationId));
    const parsed = JSON.parse(raw) as GatewayMcpVirtualServerFormDraft;
    if (
      typeof parsed?.name === "string" &&
      typeof parsed?.instructions === "string" &&
      Array.isArray(parsed?.sources)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveStoredDraft(
  organizationId: string,
  draft: GatewayMcpVirtualServerFormDraft,
): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      getDraftStorageKey(organizationId),
      JSON.stringify(draft),
    );
  } catch {
    // Session storage is best-effort for surviving OAuth redirects.
  }
}

export function GatewayMcpVirtualServerCreatePage() {
  const router = useRouter();
  const organization = useQueryOrganization();
  const organizationId = organization?.id;
  const access = useGatewaySettingsAccess(organizationId);
  const invalidateMcpServers = useInvalidateGatewayMcpServers(
    organizationId ?? "",
  );
  const [authorizingServerId, setAuthorizingServerId] = useState<string | null>(
    null,
  );
  const [oauthStartError, setOauthStartError] = useState<string | null>(null);
  const [restoredDraft] = useState<GatewayMcpVirtualServerFormDraft | null>(
    () => (organizationId ? readStoredDraft(organizationId) : null),
  );

  const shouldRedirectAway =
    organizationId !== undefined &&
    (!access.showMcp ||
      (!access.isSetupStatusPending && !access.canManageGateway));

  useEffect(() => {
    if (shouldRedirectAway && organizationId) {
      router.replace(
        buildGatewayPagePath(organizationId, GATEWAY_PAGE_SLUGS.mcp),
      );
    }
  }, [shouldRedirectAway, organizationId, router]);

  const selectableQuery = api.aiGateway.mcp.listSelectableSources.useQuery(
    { orgId: organizationId ?? "" },
    {
      enabled:
        organizationId !== undefined &&
        access.showMcp &&
        access.canManageGateway &&
        !access.showNotDeployedNotice,
    },
  );

  const createMutation = api.aiGateway.mcp.createVirtual.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-mcp-servers"),
  });

  if (!organizationId || shouldRedirectAway || access.isSetupStatusPending) {
    return (
      <Page withPadding headerProps={{ title: "New virtual server" }}>
        <div className="bg-skeleton h-96 max-w-3xl rounded-lg" />
      </Page>
    );
  }

  const mcpListHref = buildGatewayPagePath(
    organizationId,
    GATEWAY_PAGE_SLUGS.mcp,
  );
  const virtualServersHref = `${mcpListHref}?tab=${GATEWAY_MCP_TABS.virtualServers}`;
  const newPath = buildGatewayMcpVirtualServerNewPath(organizationId);

  const resolvedGatewayBaseUrl =
    selectableQuery.data?.gatewayBaseUrl ??
    (typeof window !== "undefined"
      ? getGatewayBaseUrl(new URL(window.location.origin))
      : "https://gateway.cloud.langfuse.com/v1");

  const oauthCallbackError =
    router.query.oauth_status === "error"
      ? getGatewayMcpOAuthErrorMessage(
          typeof router.query.oauth_error === "string"
            ? router.query.oauth_error
            : undefined,
        )
      : null;

  const handleAuthenticateOAuthServer = async (
    serverId: string,
    draft: GatewayMcpVirtualServerFormDraft,
  ) => {
    setAuthorizingServerId(serverId);
    setOauthStartError(null);
    saveStoredDraft(organizationId, draft);
    try {
      const destination = await startGatewayMcpOAuth({
        organizationId,
        serverId,
        returnPath: newPath,
      });
      const isRelative = destination.startsWith("/");
      await router.push(isRelative ? stripBasePath(destination) : destination);
      if (isRelative) {
        setAuthorizingServerId(null);
      }
    } catch (error) {
      setAuthorizingServerId(null);
      setOauthStartError(
        error instanceof Error
          ? error.message
          : "Could not start OAuth sign-in.",
      );
    }
  };

  const handleSaveDraftForOAuth = (draft: GatewayMcpVirtualServerFormDraft) => {
    saveStoredDraft(organizationId, draft);
  };

  const handleSubmit = async (
    values: GatewayMcpVirtualServerFormSubmitValues,
  ) => {
    try {
      const created = await createMutation.mutateAsync({
        orgId: organizationId,
        name: values.name,
        instructions: values.instructions,
        sources: values.sources,
      });
      await invalidateMcpServers({ updatedServerId: created.id });
      await router.push(buildGatewayMcpServerPath(organizationId, created.id));
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-mcp-servers");
    }
  };

  return (
    <Page
      headerProps={{
        title: "New virtual server",
        breadcrumb: [
          { name: "MCP Gateway", href: mcpListHref },
          { name: "Virtual servers", href: virtualServersHref },
          { name: "New" },
        ],
      }}
    >
      <GatewayMcpVirtualServerForm
        mode="create"
        organizationId={organizationId}
        gatewayBaseUrl={resolvedGatewayBaseUrl}
        initialValues={restoredDraft ?? EMPTY_DRAFT}
        selectableServers={selectableQuery.data?.servers ?? []}
        isLoadingSelectableServers={selectableQuery.isPending}
        oauthReturnPath={newPath}
        isSubmitting={createMutation.isPending}
        errorMessage={
          createMutation.isError
            ? (createMutation.error?.message ??
              "Could not create virtual server.")
            : (oauthStartError ?? oauthCallbackError)
        }
        cancelHref={virtualServersHref}
        authorizingServerId={authorizingServerId}
        onAuthenticateOAuthServer={handleAuthenticateOAuthServer}
        onSaveDraftForOAuth={handleSaveDraftForOAuth}
        onSubmit={handleSubmit}
      />
    </Page>
  );
}
