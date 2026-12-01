/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useState, type ReactNode } from "react";
import { useRouter } from "next/router";
import { type MutationStatus } from "@tanstack/react-query";
import {
  AZURE_TENANT_ID_PATTERN,
  AZURE_USE_DEFAULT_CREDENTIALS,
  GATEWAY_BEDROCK_ROLE_PERMISSION_POLICY,
  getInvalidLlmBaseUrlReason,
  getLlmBaseUrlFormatError,
  STORAGE_ROLE_ARN_INVALID_MESSAGE,
  STORAGE_ROLE_ARN_REGEX,
} from "@langfuse/shared";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/ui/button";
import {
  DialogBody,
  DialogController,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Input } from "@/src/components/ui/input";
import {
  GatewayAzureAuthFields,
  type GatewayAzureAuthMethod,
} from "@/src/features/ai-gateway/components/GatewayAzureAuthFields/GatewayAzureAuthFields";
import {
  GatewayBedrockRoleFields,
  type GatewayBedrockAuthMethod,
} from "@/src/features/ai-gateway/components/GatewayBedrockRoleFields/GatewayBedrockRoleFields";
import {
  AdvancedSettings,
  type ExtraHeaderRow,
} from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/AdvancedSettings/AdvancedSettings";
import { AlibabaCloudWorkspaceField } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/AlibabaCloudWorkspaceField/AlibabaCloudWorkspaceField";
import {
  AzureResourceField,
  type AzureResourceFieldValue,
} from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/AzureResourceField/AzureResourceField";
import { ConnectionTestStatus } from "@/src/features/ai-gateway/components/ConnectionTestStatus/ConnectionTestStatus";
import { type ConnectionTestFailure } from "@/src/features/ai-gateway/components/ConnectionTestStatus/components/ConnectionTestDetails/ConnectionTestDetails";
import { ConnectionConnectedSummary } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/ConnectionConnectedSummary/ConnectionConnectedSummary";
import { ConnectionNameField } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/ConnectionNameField/ConnectionNameField";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import { RegionField } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/RegionField/RegionField";
import { ProviderSelect } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/ProviderSelect";
import { SecretKeyField } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/SecretKeyField/SecretKeyField";
import {
  ALIBABA_CLOUD_DEFAULT_REGION,
  type AlibabaCloudRegion,
  alibabaCloudRegionGroups,
} from "@/src/features/ai-gateway/constants/alibabaCloudRegions";
import { bedrockRegionGroups } from "@/src/features/ai-gateway/constants/bedrockRegions";
import { providerIcons } from "@/src/features/ai-gateway/constants/providerIcons";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { vertexLocationGroups } from "@/src/features/ai-gateway/constants/vertexLocations";
import { ModelListingDeniedAlert } from "@/src/features/ai-gateway/components/ModelListingDeniedAlert/ModelListingDeniedAlert";
import { useGatewayAzureManagedIdentity } from "@/src/features/ai-gateway/hooks/useGatewayAzureManagedIdentity";
import { useGatewayBedrockRoleAuth } from "@/src/features/ai-gateway/hooks/useGatewayBedrockRoleAuth";
import { showToast } from "@/src/features/notifications/showToast";
import { alibabaCloudRegionRequiresWorkspaceId } from "@/src/features/ai-gateway/fns/alibabaCloudRegionRequiresWorkspaceId";
import {
  getAzureResource,
  getAzureResourceEndpoint,
  isAzureProjectName,
  isAzureResourceName,
} from "@/src/features/ai-gateway/fns/azureResource";
import { parseAzureDisplayClientId } from "@/src/features/ai-gateway/fns/parseAzureDisplayClientId";
import { getAvailableGatewayProviders } from "@/src/features/ai-gateway/fns/getAvailableGatewayProviders";
import { buildGatewayModelsUrl } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayModelsUrl";
import { isAlibabaCloudWorkspaceId } from "@/src/features/ai-gateway/fns/isAlibabaCloudWorkspaceId";
import { providerReportsBilledCost } from "@/src/features/ai-gateway/fns/providerReportsBilledCost";
import { supportsCustomEndpoint } from "@/src/features/ai-gateway/fns/supportsCustomEndpoint";
import { isGatewayConnectionNameError } from "@/src/features/ai-gateway/fns/isGatewayConnectionNameError";
import { isGatewayHipaaNoticeVisible } from "@/src/features/ai-gateway/fns/isGatewayHipaaNoticeVisible";
import { useCanEditModels } from "@/src/features/models/modelOwner";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { suggestGatewayConnectionName } from "@/src/features/ai-gateway/fns/suggestGatewayConnectionName";
import type {
  GatewayConnection,
  GatewayProvider,
} from "@/src/features/ai-gateway/types/gatewayProvider";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
  type RouterOutputs,
} from "@/src/utils/api";
import type { GatewayCredentialSurface } from "@/src/features/ai-gateway/types/aiGatewayAnalytics";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { getLiveConnectionNameError } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/fns/getLiveConnectionNameError";
import {
  useConnectedConnectionPriceSummary,
  type ConnectedConnectionSummary,
} from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/hooks/useConnectedConnectionPriceSummary";
import { useExistingConnectionNames } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/hooks/useExistingConnectionNames";

const EMPTY_AZURE_RESOURCE: AzureResourceFieldValue = { name: "", project: "" };
const DEFAULT_VERTEX_LOCATION = "global";
const BEDROCK_REGION_FIELD = {
  id: "gateway-bedrock-region",
  label: "AWS region",
};
const VERTEX_LOCATION_FIELD = {
  id: "gateway-vertex-location",
  label: "Location",
};
const ALIBABA_CLOUD_REGION_FIELD = {
  id: "gateway-alibaba-region",
  label: "Region",
};
const ALIBABA_CLOUD_WORKSPACE_FIELD = {
  id: "gateway-alibaba-workspace",
  label: "Workspace ID",
};

function getStoredConfigFields(
  provider: GatewayProvider,
  config: NonNullable<GatewayConnection["config"]>,
): Array<{ id: string; label: string; value: string }> {
  if ("location" in config && typeof config.location === "string") {
    return [{ ...VERTEX_LOCATION_FIELD, value: config.location }];
  }
  if (!("region" in config) || typeof config.region !== "string") {
    return [];
  }
  if (provider === "ALIBABA_CLOUD") {
    return [
      { ...ALIBABA_CLOUD_REGION_FIELD, value: config.region },
      ...("workspaceId" in config &&
      typeof config.workspaceId === "string" &&
      config.workspaceId
        ? [{ ...ALIBABA_CLOUD_WORKSPACE_FIELD, value: config.workspaceId }]
        : []),
    ];
  }
  return [{ ...BEDROCK_REGION_FIELD, value: config.region }];
}

export function ProviderDialogController({
  organizationId,
  connection,
  surface,
  onAfterCreate,
  children,
}: {
  organizationId: string;
  connection?: GatewayConnection;
  surface: GatewayCredentialSurface;
  onAfterCreate?: (created: { provider: GatewayProvider }) => void;
  children: (control: {
    openAddDialog: () => void;
    /** Opens the add dialog with this provider selected. */
    openAddDialogFor: (provider: GatewayProvider) => void;
    openEditDialog: (connection: GatewayConnection) => void;
  }) => ReactNode;
}) {
  const [provider, setProvider] = useState<GatewayProvider>(
    connection?.provider ?? "OPENAI",
  );
  /** `null` until the user types, so the name follows the provider's suggestion. */
  const [nameDraft, setNameDraft] = useState<string | null>(
    connection?.name ?? null,
  );
  const [credential, setCredential] = useState("");
  const [awsRegion, setAwsRegion] = useState("");
  const [bedrockAuthMethod, setBedrockAuthMethod] =
    useState<GatewayBedrockAuthMethod>(
      connection?.bedrockAuthMethod ?? "api_key",
    );
  const [bedrockRoleArn, setBedrockRoleArn] = useState(
    connection?.bedrockAuthMethod === "iam_role"
      ? connection.displaySecret
      : "",
  );
  const [bedrockExternalIdNonce, setBedrockExternalIdNonce] = useState(() =>
    crypto.randomUUID(),
  );
  const [vertexLocation, setVertexLocation] = useState(DEFAULT_VERTEX_LOCATION);
  const [alibabaRegion, setAlibabaRegion] = useState<string>(
    ALIBABA_CLOUD_DEFAULT_REGION,
  );
  const [alibabaWorkspaceId, setAlibabaWorkspaceId] = useState("");
  const [baseURL, setBaseURL] = useState("");
  const [azureResource, setAzureResource] =
    useState<AzureResourceFieldValue>(EMPTY_AZURE_RESOURCE);
  const [azureAuthMethod, setAzureAuthMethod] =
    useState<GatewayAzureAuthMethod>(connection?.azureAuthMethod ?? "api_key");
  const [azureTenantId, setAzureTenantId] = useState("");
  const [azureClientId, setAzureClientId] = useState("");
  const [azureClientSecret, setAzureClientSecret] = useState("");
  const [azureManagedIdentityClientId, setAzureManagedIdentityClientId] =
    useState(
      connection?.azureAuthMethod === "managed_identity"
        ? parseAzureDisplayClientId(connection.displaySecret)
        : "",
    );
  const [extraHeaders, setExtraHeaders] = useState<ExtraHeaderRow[]>([]);
  const priceSummary = useConnectedConnectionPriceSummary(organizationId);
  const {
    summary: connectedSummary,
    setSummary: setConnectedSummary,
    isCheckingPrices,
    isUpdatingDisableUnpriced,
    loadSummary: loadUnpricedConnectionSummary,
    toggleDisableUnpriced: handleToggleDisableUnpriced,
    resetMutation: resetUpdateModelsMutation,
  } = priceSummary;
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const existingNames = useExistingConnectionNames(organizationId);
  const canReadOrganizationModels = useHasOrganizationAccess({
    organizationId,
    scope: "organizationModels:read",
  });
  const canEditOrganizationModels = useCanEditModels({
    scope: "organization",
    organizationId,
  });
  const canCheckMissingPrices =
    canReadOrganizationModels && canEditOrganizationModels;
  const { region, isLangfuseCloud } = useLangfuseCloudRegion();
  const name =
    nameDraft ?? suggestGatewayConnectionName(provider, existingNames);
  const test = api.aiGateway.testConnection.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-providers"),
  });
  const create = api.aiGateway.createConnection.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-providers"),
  });
  const update = api.aiGateway.updateConnection.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "ai-gateway-providers"),
  });
  const isSaving = create.isPending || update.isPending || isCheckingPrices;
  /** Stays true until reset, while the dialog awaits the list refetch before closing. */
  const isSaved = create.isSuccess || update.isSuccess;
  const isPending = test.isPending || isSaving || isUpdatingDisableUnpriced;
  const saveError = create.error ?? update.error;
  const serverNameError =
    saveError && isGatewayConnectionNameError(saveError.message)
      ? saveError.message
      : null;
  const serverBaseURLError = saveError
    ? getInvalidLlmBaseUrlReason(saveError.message)
    : null;
  const testOutcome = getTestOutcome(test);

  /** Skips the live check after saving, as the refetched list already holds the saved name. */
  const getNameError = (selectedConnection: GatewayConnection | null) =>
    isSaved
      ? null
      : (getLiveConnectionNameError({
          name,
          currentName: selectedConnection?.name,
          existingNames,
        }) ?? serverNameError);

  /** The server skips an unchanged base URL, as it was validated when it was saved. */
  const getBaseURLFormatError = (
    selectedConnection: GatewayConnection | null,
  ) => {
    const trimmed = baseURL.trim();
    return trimmed && trimmed !== (selectedConnection?.baseURL ?? "")
      ? getLlmBaseUrlFormatError(trimmed, isLangfuseCloud)
      : null;
  };

  /** Bedrock's region, Vertex AI's location and Alibaba Cloud's region/workspace are fixed once saved, so edits reuse the stored config. */
  const getConfig = (selectedConnection: GatewayConnection | null) => {
    if (selectedConnection) return selectedConnection.config ?? undefined;
    if (provider === "BEDROCK") return { region: awsRegion.trim() };
    if (provider === "VERTEX") return { location: vertexLocation };
    if (provider === "ALIBABA_CLOUD") {
      const workspaceId = alibabaWorkspaceId.trim();
      return {
        region: alibabaRegion as AlibabaCloudRegion,
        ...(workspaceId ? { workspaceId } : {}),
      };
    }
    return undefined;
  };

  /**
   * Bedrock, xAI, Vercel, Google AI Studio and Vertex AI have no custom
   * endpoint, and Azure only the endpoint of its resource and project.
   * When editing, a blank header value keeps the stored value, so those rows
   * are sent; a new connection has no stored values and drops them.
   */
  const getEndpoint = (selectedConnection: GatewayConnection | null) => {
    const selectedProvider = selectedConnection?.provider ?? provider;
    if (selectedProvider === "AZURE") {
      return {
        baseURL: isValidAzureResource(azureResource)
          ? getAzureResourceEndpoint(azureResource)
          : null,
      };
    }
    if (!supportsCustomEndpoint(selectedProvider)) {
      return {};
    }
    const headers = extraHeaders.filter(
      (header) =>
        header.key.trim() && (selectedConnection !== null || header.value),
    );
    return {
      baseURL: baseURL.trim() || null,
      extraHeaders: Object.fromEntries(
        headers.map((header) => [header.key.trim(), header.value]),
      ),
    };
  };

  const loadEndpoint = (selectedConnection: GatewayConnection | null) => {
    setBaseURL(selectedConnection?.baseURL ?? "");
    const resource = getAzureResource(selectedConnection?.baseURL ?? "");
    setAzureResource(
      resource
        ? { name: resource.name, project: resource.project ?? "" }
        : EMPTY_AZURE_RESOURCE,
    );
    setExtraHeaders(
      (selectedConnection?.extraHeaderKeys ?? []).map((key) => ({
        id: crypto.randomUUID(),
        key,
        value: "",
      })),
    );
  };

  const loadBedrockRoleState = (
    selectedConnection: GatewayConnection | null,
  ) => {
    setBedrockAuthMethod(selectedConnection?.bedrockAuthMethod ?? "api_key");
    setBedrockRoleArn(
      selectedConnection?.bedrockAuthMethod === "iam_role"
        ? selectedConnection.displaySecret
        : "",
    );
    setBedrockExternalIdNonce(crypto.randomUUID());
  };

  const loadAzureAuthState = (selectedConnection: GatewayConnection | null) => {
    setAzureAuthMethod(selectedConnection?.azureAuthMethod ?? "api_key");
    setAzureTenantId("");
    setAzureClientId("");
    setAzureClientSecret("");
    setAzureManagedIdentityClientId(
      selectedConnection?.azureAuthMethod === "managed_identity"
        ? parseAzureDisplayClientId(selectedConnection.displaySecret)
        : "",
    );
  };

  const resetMutations = () => {
    test.reset();
    create.reset();
    update.reset();
    resetUpdateModelsMutation();
  };

  const reset = () => {
    setProvider("OPENAI");
    setNameDraft(null);
    setCredential("");
    setAwsRegion("");
    loadBedrockRoleState(null);
    loadAzureAuthState(null);
    setVertexLocation(DEFAULT_VERTEX_LOCATION);
    setAlibabaRegion(ALIBABA_CLOUD_DEFAULT_REGION);
    setAlibabaWorkspaceId("");
    loadEndpoint(null);
    resetMutations();
  };

  /** Resetting a pending mutation would re-enable saving mid-request. */
  const clearSaveError = () => {
    if (create.isError) create.reset();
    if (update.isError) update.reset();
  };

  const clearTestResult = () => {
    if (!test.isPending && !test.isIdle) test.reset();
  };

  const updateProvider = (value: GatewayProvider) => {
    setProvider(value);
    clearSaveError();
  };

  const updateName = (value: string) => {
    setNameDraft(value);
    clearSaveError();
  };

  const updateBaseURL = (value: string) => {
    setBaseURL(value);
    clearSaveError();
  };

  const resolveDialogCredential = (
    selectedConnection: GatewayConnection | null,
    forSave: boolean,
  ) => {
    const selectedProvider = selectedConnection?.provider ?? provider;
    if (selectedProvider === "BEDROCK" && bedrockAuthMethod === "iam_role") {
      const roleArn = bedrockRoleArn.trim();
      const isUnchangedRole =
        forSave &&
        selectedConnection?.bedrockAuthMethod === "iam_role" &&
        roleArn === selectedConnection.displaySecret;
      return {
        credential:
          isUnchangedRole || !roleArn ? undefined : JSON.stringify({ roleArn }),
        nonce: bedrockExternalIdNonce,
      };
    }
    if (selectedProvider === "AZURE") {
      return {
        credential: resolveAzureCredentialPayload({
          selectedConnection,
          forSave,
          isHostChanged: isAzureResourceHostChanged(
            selectedConnection,
            azureResource,
          ),
          authMethod: azureAuthMethod,
          apiKey: credential,
          tenantId: azureTenantId,
          clientId: azureClientId,
          clientSecret: azureClientSecret,
          managedIdentityClientId: azureManagedIdentityClientId,
        }),
        nonce: undefined,
      };
    }
    return {
      credential: credential || undefined,
      nonce: undefined,
    };
  };

  const testCredential = async (
    selectedConnection: GatewayConnection | null,
  ) => {
    const resolved = resolveDialogCredential(selectedConnection, false);
    if (!resolved.credential) return;
    try {
      await test.mutateAsync({
        orgId: organizationId,
        id: selectedConnection?.id,
        provider: selectedConnection?.provider ?? provider,
        credential: resolved.credential,
        bedrockExternalIdNonce: resolved.nonce,
        config: getConfig(selectedConnection),
        ...getEndpoint(selectedConnection),
      });
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-providers");
    }
  };

  const submit = async (
    selectedConnection: GatewayConnection | null,
    closeDialog: () => void,
  ) => {
    /** Saving re-validates on the server, so an earlier test result no longer applies. */
    test.reset();
    const resolved = resolveDialogCredential(selectedConnection, true);
    try {
      let saved;
      let summary: ConnectedConnectionSummary | null = null;
      if (selectedConnection) {
        saved = await update.mutateAsync({
          orgId: organizationId,
          id: selectedConnection.id,
          name,
          ...(resolved.credential ? { credential: resolved.credential } : {}),
          ...(resolved.credential && resolved.nonce
            ? { bedrockExternalIdNonce: resolved.nonce }
            : {}),
          ...getEndpoint(selectedConnection),
        });
        capture("ai_gateway:provider_credential_updated", {
          orgId: organizationId,
          provider: selectedConnection.provider,
          isRenamed: name.trim() !== selectedConnection.name,
          isCredentialReplaced: Boolean(resolved.credential),
          ...toEndpointUsage(saved),
        });
      } else {
        if (!resolved.credential) return;
        saved = await create.mutateAsync({
          orgId: organizationId,
          provider,
          name,
          credential: resolved.credential,
          bedrockExternalIdNonce: resolved.nonce,
          config: getConfig(null),
          ...getEndpoint(null),
        });
        capture("ai_gateway:provider_credential_added", {
          orgId: organizationId,
          surface,
          provider,
          isFirstCredential: existingNames.length === 0,
          ...toEndpointUsage(saved),
        });
        onAfterCreate?.({ provider });
        if (
          !saved.modelListingDenied &&
          canCheckMissingPrices &&
          !providerReportsBilledCost(saved.provider)
        ) {
          summary = await loadUnpricedConnectionSummary(saved);
        }
      }
      if (saved.modelListingDenied) {
        showToast({
          type: "WARNING",
          analytics: {
            errorOrigin: "backend",
            errorCategory: "permission",
            operation: selectedConnection
              ? "aiGateway.updateConnection"
              : "aiGateway.createConnection",
          },
          title: "Connection saved, but its models can't be listed",
        });
      }

      /** Pins the autofilled name so the refetched list cannot bump it to the next suffix. */
      setNameDraft(name);
      await Promise.all([
        utils.aiGateway.listConnections.invalidate({ orgId: organizationId }),
        utils.aiGateway.listModelConnections.invalidate({
          orgId: organizationId,
        }),
        utils.aiGateway.refreshModels.invalidate({ orgId: organizationId }),
        ...(summary
          ? [
              utils.aiGateway.getConnection.invalidate({
                orgId: organizationId,
                id: summary.connectionId,
              }),
            ]
          : []),
      ]);
      if (summary) {
        setConnectedSummary(summary);
        return;
      }
      closeDialog();
      reset();
    } catch (error) {
      reportNonTrpcError(error, "ai-gateway-providers");
    }
  };

  return (
    <DialogController<GatewayConnection | null>
      size={connectedSummary ? "default" : "md"}
      closeOnInteractionOutside={false}
      onDismiss={reset}
      onBeforeClose={() => !isPending}
      renderContent={({ state: selectedConnection, closeDialog }) => {
        if (connectedSummary) {
          const ProviderIcon = providerIcons[connectedSummary.provider];
          const setPricesLabel =
            connectedSummary.unpricedModels.length === 1
              ? "Set price"
              : "Set prices";
          const handleSetPrices = () => {
            const targetConnectionId = connectedSummary.connectionId;
            closeDialog();
            router.push(
              buildGatewayModelsUrl(organizationId, targetConnectionId, {
                priceFilter: "unpriced",
              }),
            );
          };

          return (
            <>
              <DialogHeader>
                <DialogTitle>
                  <span className="inline-flex items-center gap-2">
                    <ProviderIcon size="base" aria-hidden />
                    <span className="ph-no-capture">
                      {connectedSummary.connectionName} connected
                    </span>
                  </span>
                </DialogTitle>
              </DialogHeader>
              <DialogBody>
                <ConnectionConnectedSummary
                  totalModelCount={connectedSummary.totalModelCount}
                  unpricedModels={connectedSummary.unpricedModels}
                  disableUnpriced={connectedSummary.disableUnpriced}
                  isUpdatingDisableUnpriced={isUpdatingDisableUnpriced}
                  onToggleDisableUnpriced={handleToggleDisableUnpriced}
                  onSetPrices={handleSetPrices}
                />
              </DialogBody>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={isUpdatingDisableUnpriced}
                  onClick={closeDialog}
                >
                  Later
                </Button>
                <Button
                  disabled={isUpdatingDisableUnpriced}
                  onClick={handleSetPrices}
                >
                  {setPricesLabel}
                </Button>
              </DialogFooter>
            </>
          );
        }

        const nameError = getNameError(selectedConnection);
        const config = getConfig(selectedConnection);
        const isMissingRegion =
          config !== undefined && "region" in config && config.region === "";
        const storedConfigFields = selectedConnection?.config
          ? getStoredConfigFields(
              selectedConnection.provider,
              selectedConnection.config,
            )
          : [];
        const dialogProvider = selectedConnection?.provider ?? provider;
        const trimmedAlibabaWorkspaceId = alibabaWorkspaceId.trim();
        const isAlibabaWorkspaceRequired =
          alibabaCloudRegionRequiresWorkspaceId(alibabaRegion);
        const isInvalidAlibabaConfig =
          !selectedConnection &&
          provider === "ALIBABA_CLOUD" &&
          ((isAlibabaWorkspaceRequired && !trimmedAlibabaWorkspaceId) ||
            (trimmedAlibabaWorkspaceId.length > 0 &&
              !isAlibabaCloudWorkspaceId(trimmedAlibabaWorkspaceId)));
        const isBedrockIamRole =
          dialogProvider === "BEDROCK" && bedrockAuthMethod === "iam_role";
        const trimmedRoleArn = bedrockRoleArn.trim();
        const roleArnError =
          isBedrockIamRole &&
          trimmedRoleArn.length > 0 &&
          !STORAGE_ROLE_ARN_REGEX.test(trimmedRoleArn)
            ? STORAGE_ROLE_ARN_INVALID_MESSAGE
            : null;
        const trimmedAzureTenantId = azureTenantId.trim();
        const azureTenantIdError =
          dialogProvider === "AZURE" &&
          azureAuthMethod === "service_principal" &&
          trimmedAzureTenantId.length > 0 &&
          !AZURE_TENANT_ID_PATTERN.test(trimmedAzureTenantId)
            ? "Tenant ID must be a directory (tenant) ID or a verified domain name."
            : null;
        const hasValidTestCredential = hasValidDialogTestCredential({
          provider: dialogProvider,
          bedrockAuthMethod,
          trimmedRoleArn,
          roleArnError,
          azureAuthMethod,
          azureTenantId,
          azureTenantIdError,
          azureClientId,
          azureClientSecret,
          credential,
        });
        const isMissingCredentialForSave = isMissingDialogSaveCredential({
          selectedConnection,
          provider: dialogProvider,
          bedrockAuthMethod,
          trimmedRoleArn,
          roleArnError,
          azureAuthMethod,
          isAzureHostChanged: isAzureResourceHostChanged(
            selectedConnection,
            azureResource,
          ),
          azureTenantId,
          azureTenantIdError,
          azureClientId,
          azureClientSecret,
          credential,
        });
        const isMissingEndpoint =
          dialogProvider === "AZURE" && !isValidAzureResource(azureResource);
        const hasBaseURLField = supportsCustomEndpoint(dialogProvider);
        const baseURLFormatError = hasBaseURLField
          ? getBaseURLFormatError(selectedConnection)
          : null;
        // Server rejections can be transient, like a failed DNS lookup, so
        // only format errors block a retry.
        const baseURLError = hasBaseURLField
          ? (baseURLFormatError ?? serverBaseURLError)
          : null;
        const isSaveError =
          Boolean(saveError) &&
          !serverNameError &&
          !(hasBaseURLField && serverBaseURLError);
        return (
          <>
            <DialogHeader>
              <DialogTitle>
                {selectedConnection ? "Edit connection" : "Add connection"}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="gap-6">
              {isGatewayHipaaNoticeVisible(region) ? (
                <Banner variant="info" title="HIPAA region">
                  Requests are forwarded to the provider you configure, using
                  your provider connection and on your instruction. Make sure
                  you have a BAA with that provider before sending PHI.
                </Banner>
              ) : null}
              {selectedConnection ? (
                <div>
                  <FieldHeader
                    htmlFor="gateway-provider"
                    label="Provider"
                    description="Fixed once the connection is saved."
                  />
                  <Input
                    id="gateway-provider"
                    value={providerLabels[selectedConnection.provider]}
                    disabled
                  />
                </div>
              ) : (
                <ProviderSelect
                  providers={getAvailableGatewayProviders()}
                  value={provider}
                  onChange={updateProvider}
                />
              )}
              <ConnectionNameField
                name={name}
                nameError={nameError}
                onNameChange={updateName}
              />
              {storedConfigFields.map((field) => (
                <div key={field.id}>
                  <FieldHeader
                    htmlFor={field.id}
                    label={field.label}
                    description="Fixed once the connection is saved."
                  />
                  <Input id={field.id} value={field.value} disabled />
                </div>
              ))}
              {!selectedConnection && provider === "BEDROCK" ? (
                <RegionField
                  id={BEDROCK_REGION_FIELD.id}
                  label={BEDROCK_REGION_FIELD.label}
                  description="Requests go to Bedrock in this region. It can't be changed after saving."
                  groups={bedrockRegionGroups}
                  value={awsRegion}
                  onChange={setAwsRegion}
                />
              ) : null}
              {!selectedConnection && provider === "VERTEX" ? (
                <RegionField
                  id={VERTEX_LOCATION_FIELD.id}
                  label={VERTEX_LOCATION_FIELD.label}
                  description="Requests go to Vertex AI in this location. It can't be changed after saving."
                  groups={vertexLocationGroups}
                  value={vertexLocation}
                  onChange={setVertexLocation}
                />
              ) : null}
              {!selectedConnection && provider === "ALIBABA_CLOUD" ? (
                <>
                  <RegionField
                    id={ALIBABA_CLOUD_REGION_FIELD.id}
                    label={ALIBABA_CLOUD_REGION_FIELD.label}
                    description="Requests go to Alibaba Cloud Model Studio in this region. It can't be changed after saving."
                    groups={alibabaCloudRegionGroups}
                    value={alibabaRegion}
                    onChange={setAlibabaRegion}
                  />
                  <AlibabaCloudWorkspaceField
                    value={alibabaWorkspaceId}
                    required={isAlibabaWorkspaceRequired}
                    onChange={setAlibabaWorkspaceId}
                  />
                </>
              ) : null}
              {dialogProvider === "AZURE" ? (
                <AzureResourceField
                  value={azureResource}
                  isEditing={Boolean(selectedConnection)}
                  onChange={setAzureResource}
                />
              ) : null}
              {dialogProvider === "BEDROCK" ? (
                <BedrockConnectionCredentialField
                  organizationId={organizationId}
                  selectedConnection={selectedConnection}
                  authMethod={bedrockAuthMethod}
                  roleArn={bedrockRoleArn}
                  roleArnError={roleArnError}
                  nonce={bedrockExternalIdNonce}
                  credential={credential}
                  onAuthMethodChange={(nextMethod) => {
                    setBedrockAuthMethod(nextMethod);
                    clearSaveError();
                    test.reset();
                  }}
                  onRoleArnChange={(nextRoleArn) => {
                    setBedrockRoleArn(nextRoleArn);
                    clearSaveError();
                  }}
                  onCredentialChange={setCredential}
                />
              ) : null}
              {dialogProvider === "AZURE" ? (
                <AzureConnectionCredentialField
                  organizationId={organizationId}
                  selectedConnection={selectedConnection}
                  authMethod={azureAuthMethod}
                  tenantId={azureTenantId}
                  tenantIdError={azureTenantIdError}
                  clientId={azureClientId}
                  clientSecret={azureClientSecret}
                  managedIdentityClientId={azureManagedIdentityClientId}
                  credential={credential}
                  onAuthMethodChange={(nextMethod) => {
                    setAzureAuthMethod(nextMethod);
                    clearSaveError();
                    test.reset();
                  }}
                  onTenantIdChange={(value) => {
                    setAzureTenantId(value);
                    clearSaveError();
                    clearTestResult();
                  }}
                  onClientIdChange={(value) => {
                    setAzureClientId(value);
                    clearSaveError();
                    clearTestResult();
                  }}
                  onClientSecretChange={(value) => {
                    setAzureClientSecret(value);
                    clearSaveError();
                    clearTestResult();
                  }}
                  onManagedIdentityClientIdChange={(value) => {
                    setAzureManagedIdentityClientId(value);
                    clearSaveError();
                    clearTestResult();
                  }}
                  onCredentialChange={setCredential}
                />
              ) : null}
              {dialogProvider !== "BEDROCK" && dialogProvider !== "AZURE" ? (
                <SecretKeyField
                  provider={dialogProvider}
                  credential={credential}
                  hasSavedKey={Boolean(selectedConnection)}
                  onCredentialChange={setCredential}
                />
              ) : null}
              {hasBaseURLField ? (
                <AdvancedSettings
                  provider={dialogProvider}
                  baseURL={baseURL}
                  baseURLError={baseURLError}
                  headers={extraHeaders}
                  storedHeaderKeys={selectedConnection?.extraHeaderKeys ?? []}
                  isEditing={Boolean(selectedConnection)}
                  onBaseURLChange={updateBaseURL}
                  onHeadersChange={setExtraHeaders}
                />
              ) : null}
              {selectedConnection && name.trim() !== selectedConnection.name ? (
                <Banner variant="warning" title="Renaming changes model slugs">
                  Requests using model slugs with the old connection name will
                  stop resolving.
                </Banner>
              ) : null}
              {isSaveError ? (
                <Banner variant="error" title="Connection could not be saved">
                  {/* Base URL validation and provider errors can echo the configured host. */}
                  <span className="ph-no-capture">{saveError?.message}</span>
                </Banner>
              ) : null}
              {test.data?.success &&
              test.data.modelListingDenied &&
              !isSaveError ? (
                <ModelListingDeniedAlert provider={dialogProvider} />
              ) : null}
            </DialogBody>
            <DialogFooter>
              {testOutcome ? (
                <ConnectionTestStatus
                  status={testOutcome.status}
                  failure={testOutcome.failure}
                />
              ) : null}
              <Button
                variant="secondary"
                disabled={
                  !hasValidTestCredential ||
                  isMissingRegion ||
                  isInvalidAlibabaConfig ||
                  isMissingEndpoint ||
                  Boolean(baseURLFormatError) ||
                  isPending
                }
                loading={test.isPending}
                onClick={() => testCredential(selectedConnection)}
              >
                {test.isSuccess || test.isError ? "Test again" : "Test"}
              </Button>
              <Button
                disabled={
                  !name.trim() ||
                  Boolean(nameError) ||
                  isMissingCredentialForSave ||
                  isMissingRegion ||
                  isInvalidAlibabaConfig ||
                  isMissingEndpoint ||
                  Boolean(baseURLFormatError) ||
                  isPending ||
                  isSaved
                }
                loading={isSaving}
                onClick={() => submit(selectedConnection, closeDialog)}
              >
                Test and save
              </Button>
            </DialogFooter>
          </>
        );
      }}
    >
      {({ openDialog }) => {
        const openAddDialogFor = (selectedProvider: GatewayProvider) => {
          setProvider(selectedProvider);
          setNameDraft(connection?.name ?? null);
          setCredential("");
          setAwsRegion("");
          loadBedrockRoleState(connection ?? null);
          loadAzureAuthState(connection ?? null);
          setVertexLocation(DEFAULT_VERTEX_LOCATION);
          setAlibabaRegion(ALIBABA_CLOUD_DEFAULT_REGION);
          setAlibabaWorkspaceId("");
          loadEndpoint(connection ?? null);
          setConnectedSummary(null);
          resetMutations();
          openDialog(connection ?? null);
        };
        return children({
          openAddDialog: () =>
            openAddDialogFor(connection?.provider ?? "OPENAI"),
          openAddDialogFor,
          openEditDialog: (selectedConnection) => {
            setProvider(selectedConnection.provider);
            setNameDraft(selectedConnection.name);
            setCredential("");
            setAwsRegion("");
            loadBedrockRoleState(selectedConnection);
            loadAzureAuthState(selectedConnection);
            setVertexLocation(DEFAULT_VERTEX_LOCATION);
            setAlibabaRegion(ALIBABA_CLOUD_DEFAULT_REGION);
            setAlibabaWorkspaceId("");
            loadEndpoint(selectedConnection);
            setConnectedSummary(null);
            resetMutations();
            openDialog(selectedConnection);
          },
        });
      }}
    </DialogController>
  );
}

const BEDROCK_CONNECTION_ROLE_DESCRIPTION =
  "Let the Langfuse cross-account role assume your role with this external ID, then allow the role to invoke Bedrock models. The external ID belongs to this connection and stays the same when you change the role.";

function BedrockConnectionCredentialField({
  organizationId,
  selectedConnection,
  authMethod,
  roleArn,
  roleArnError,
  nonce,
  credential,
  onAuthMethodChange,
  onRoleArnChange,
  onCredentialChange,
}: {
  organizationId: string;
  selectedConnection: GatewayConnection | null;
  authMethod: GatewayBedrockAuthMethod;
  roleArn: string;
  roleArnError: string | null;
  nonce: string;
  credential: string;
  onAuthMethodChange: (method: GatewayBedrockAuthMethod) => void;
  onRoleArnChange: (roleArn: string) => void;
  onCredentialChange: (credential: string) => void;
}) {
  const roleAuth = useGatewayBedrockRoleAuth({
    organizationId,
    target: "connection",
    resourceId: selectedConnection?.id,
    nonce,
    enabled: true,
    externalIdEnabled: authMethod === "iam_role",
  });
  // Keep an existing IAM-role connection editable even if the deployment disables role auth.
  const usesIamRole = selectedConnection?.bedrockAuthMethod === "iam_role";
  const isIamRoleDisabled = !roleAuth.isAvailable && !usesIamRole;
  const iamRoleDisabledReason = isIamRoleDisabled
    ? roleAuth.unavailableReason
    : null;

  return (
    <GatewayBedrockRoleFields
      authMethod={authMethod}
      onAuthMethodChange={onAuthMethodChange}
      isIamRoleDisabled={isIamRoleDisabled}
      iamRoleDisabledReason={iamRoleDisabledReason}
      roleArn={roleArn}
      roleArnError={roleArnError}
      onRoleArnChange={onRoleArnChange}
      crossAccountRoleArn={roleAuth.crossAccountRoleArn}
      externalId={roleAuth.externalId}
      permissionPolicy={GATEWAY_BEDROCK_ROLE_PERMISSION_POLICY}
      setupDescription={BEDROCK_CONNECTION_ROLE_DESCRIPTION}
    >
      <SecretKeyField
        provider="BEDROCK"
        credential={credential}
        hasSavedKey={
          Boolean(selectedConnection) &&
          selectedConnection?.bedrockAuthMethod !== "iam_role"
        }
        onCredentialChange={onCredentialChange}
      />
    </GatewayBedrockRoleFields>
  );
}

function AzureConnectionCredentialField({
  organizationId,
  selectedConnection,
  authMethod,
  tenantId,
  tenantIdError,
  clientId,
  clientSecret,
  managedIdentityClientId,
  credential,
  onAuthMethodChange,
  onTenantIdChange,
  onClientIdChange,
  onClientSecretChange,
  onManagedIdentityClientIdChange,
  onCredentialChange,
}: {
  organizationId: string;
  selectedConnection: GatewayConnection | null;
  authMethod: GatewayAzureAuthMethod;
  tenantId: string;
  tenantIdError: string | null;
  clientId: string;
  clientSecret: string;
  managedIdentityClientId: string;
  credential: string;
  onAuthMethodChange: (method: GatewayAzureAuthMethod) => void;
  onTenantIdChange: (tenantId: string) => void;
  onClientIdChange: (clientId: string) => void;
  onClientSecretChange: (clientSecret: string) => void;
  onManagedIdentityClientIdChange: (clientId: string) => void;
  onCredentialChange: (credential: string) => void;
}) {
  const managedIdentity = useGatewayAzureManagedIdentity({
    organizationId,
    enabled: true,
  });
  // Keep an existing managed-identity connection editable even if the deployment disables it.
  const usesManagedIdentity =
    selectedConnection?.azureAuthMethod === "managed_identity";
  const isManagedIdentityDisabled =
    !managedIdentity.isAvailable && !usesManagedIdentity;
  const managedIdentityDisabledReason = isManagedIdentityDisabled
    ? managedIdentity.unavailableReason
    : null;
  const hasSavedServicePrincipal =
    selectedConnection?.azureAuthMethod === "service_principal";
  const savedServicePrincipalClientId = hasSavedServicePrincipal
    ? parseAzureDisplayClientId(selectedConnection.displaySecret)
    : undefined;

  return (
    <GatewayAzureAuthFields
      authMethod={authMethod}
      onAuthMethodChange={onAuthMethodChange}
      isLangfuseCloud={managedIdentity.isLangfuseCloud}
      isManagedIdentityDisabled={isManagedIdentityDisabled}
      managedIdentityDisabledReason={managedIdentityDisabledReason}
      tenantId={tenantId}
      tenantIdError={tenantIdError}
      onTenantIdChange={onTenantIdChange}
      clientId={clientId}
      onClientIdChange={onClientIdChange}
      clientSecret={clientSecret}
      onClientSecretChange={onClientSecretChange}
      hasSavedServicePrincipal={hasSavedServicePrincipal}
      savedServicePrincipalClientId={savedServicePrincipalClientId}
      managedIdentityClientId={managedIdentityClientId}
      onManagedIdentityClientIdChange={onManagedIdentityClientIdChange}
    >
      <SecretKeyField
        provider="AZURE"
        credential={credential}
        hasSavedKey={
          Boolean(selectedConnection) &&
          selectedConnection?.azureAuthMethod === "api_key"
        }
        onCredentialChange={onCredentialChange}
      />
    </GatewayAzureAuthFields>
  );
}

function resolveAzureCredentialPayload(params: {
  selectedConnection: GatewayConnection | null;
  forSave: boolean;
  isHostChanged: boolean;
  authMethod: GatewayAzureAuthMethod;
  apiKey: string;
  tenantId: string;
  clientId: string;
  clientSecret: string;
  managedIdentityClientId: string;
}): string | undefined {
  switch (params.authMethod) {
    case "api_key":
      return params.apiKey || undefined;
    case "service_principal": {
      const tenantId = params.tenantId.trim();
      const clientId = params.clientId.trim();
      if (!tenantId || !clientId || !params.clientSecret) return undefined;
      return JSON.stringify({
        tenantId,
        clientId,
        clientSecret: params.clientSecret,
      });
    }
    case "managed_identity": {
      const trimmedClientId = params.managedIdentityClientId.trim();
      const savedClientId =
        params.selectedConnection?.azureAuthMethod === "managed_identity"
          ? parseAzureDisplayClientId(params.selectedConnection.displaySecret)
          : "";
      const isUnchanged =
        params.forSave &&
        !params.isHostChanged &&
        params.selectedConnection?.azureAuthMethod === "managed_identity" &&
        trimmedClientId === savedClientId;
      if (isUnchanged) return undefined;
      return trimmedClientId
        ? JSON.stringify({ managedIdentityClientId: trimmedClientId })
        : AZURE_USE_DEFAULT_CREDENTIALS;
    }
  }
}

function hasValidDialogTestCredential(params: {
  provider: GatewayProvider;
  bedrockAuthMethod: GatewayBedrockAuthMethod;
  trimmedRoleArn: string;
  roleArnError: string | null;
  azureAuthMethod: GatewayAzureAuthMethod;
  azureTenantId: string;
  azureTenantIdError: string | null;
  azureClientId: string;
  azureClientSecret: string;
  credential: string;
}): boolean {
  if (
    params.provider === "BEDROCK" &&
    params.bedrockAuthMethod === "iam_role"
  ) {
    return params.trimmedRoleArn.length > 0 && !params.roleArnError;
  }
  if (params.provider === "AZURE") {
    switch (params.azureAuthMethod) {
      case "api_key":
        return Boolean(params.credential);
      case "service_principal":
        return (
          Boolean(params.azureTenantId.trim()) &&
          Boolean(params.azureClientId.trim()) &&
          Boolean(params.azureClientSecret) &&
          !params.azureTenantIdError
        );
      case "managed_identity":
        return true;
    }
  }
  return Boolean(params.credential);
}

function isAzureResourceHostChanged(
  selectedConnection: GatewayConnection | null,
  azureResource: AzureResourceFieldValue,
): boolean {
  return Boolean(
    selectedConnection?.baseURL &&
    isValidAzureResource(azureResource) &&
    new URL(getAzureResourceEndpoint(azureResource)).origin !==
      new URL(selectedConnection.baseURL).origin,
  );
}

function isMissingDialogSaveCredential(params: {
  selectedConnection: GatewayConnection | null;
  provider: GatewayProvider;
  bedrockAuthMethod: GatewayBedrockAuthMethod;
  trimmedRoleArn: string;
  roleArnError: string | null;
  azureAuthMethod: GatewayAzureAuthMethod;
  isAzureHostChanged: boolean;
  azureTenantId: string;
  azureTenantIdError: string | null;
  azureClientId: string;
  azureClientSecret: string;
  credential: string;
}): boolean {
  if (
    params.provider === "BEDROCK" &&
    params.bedrockAuthMethod === "iam_role"
  ) {
    return !params.trimmedRoleArn || Boolean(params.roleArnError);
  }
  if (params.provider === "AZURE") {
    switch (params.azureAuthMethod) {
      case "api_key": {
        const isSwitchingToApiKey =
          Boolean(params.selectedConnection) &&
          params.selectedConnection?.azureAuthMethod !== "api_key";
        return (
          (!params.selectedConnection ||
            isSwitchingToApiKey ||
            params.isAzureHostChanged) &&
          !params.credential
        );
      }
      case "service_principal": {
        const trimmedTenantId = params.azureTenantId.trim();
        const trimmedClientId = params.azureClientId.trim();
        const hasAnyField = Boolean(
          trimmedTenantId || trimmedClientId || params.azureClientSecret,
        );
        const isKeepingSaved =
          !params.isAzureHostChanged &&
          params.selectedConnection?.azureAuthMethod === "service_principal" &&
          !hasAnyField;
        if (isKeepingSaved) return false;
        return (
          !trimmedTenantId ||
          !trimmedClientId ||
          !params.azureClientSecret ||
          Boolean(params.azureTenantIdError)
        );
      }
      case "managed_identity":
        return false;
    }
  }
  const isSwitchingBedrockToApiKey =
    Boolean(params.selectedConnection) &&
    params.provider === "BEDROCK" &&
    params.selectedConnection?.bedrockAuthMethod === "iam_role" &&
    params.bedrockAuthMethod === "api_key" &&
    !params.credential;
  return (
    (!params.selectedConnection && !params.credential) ||
    isSwitchingBedrockToApiKey
  );
}

/**
 * Reads the saved connection, as the server drops blank header rows it has no
 * value for. Azure's endpoint is its resource, not a custom base URL.
 */
function toEndpointUsage(
  connection: Pick<
    GatewayConnection,
    "provider" | "baseURL" | "extraHeaderKeys"
  >,
) {
  return {
    hasCustomBaseUrl:
      supportsCustomEndpoint(connection.provider) &&
      Boolean(connection.baseURL),
    extraHeaderCount: connection.extraHeaderKeys.length,
  };
}

function isValidAzureResource({ name, project }: AzureResourceFieldValue) {
  return (
    isAzureResourceName(name) &&
    (project.trim() === "" || isAzureProjectName(project))
  );
}

/** A provider refusing the credential resolves the test; other failures reject it. */
function getTestOutcome({
  status,
  data,
  error,
}: {
  status: MutationStatus;
  data?: TestConnectionResult;
  error: { message: string } | null;
}): TestOutcome | null {
  if (status === "idle") return null;
  if (status === "pending") return { status };
  if (error) {
    return {
      status: "error",
      failure: {
        title: "Error",
        status: null,
        statusText: null,
        body: error.message,
      },
    };
  }
  if (data && !data.success) {
    return {
      status: "error",
      failure: { title: "Provider response", ...data.providerResponse },
    };
  }
  return { status: "success" };
}

type TestConnectionResult = RouterOutputs["aiGateway"]["testConnection"];

type TestOutcome = {
  status: Exclude<MutationStatus, "idle">;
  failure?: ConnectionTestFailure;
};
