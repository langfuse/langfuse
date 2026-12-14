import { useState } from "react";
import { Check, Copy } from "@langfuse/icons";
import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import {
  GATEWAY_MCP_AUTH_HEADER_PRESET_OPTIONS,
  GATEWAY_MCP_AUTH_LABELS,
  GATEWAY_MCP_AUTH_METHOD_OPTIONS,
  GATEWAY_MCP_CAPABILITY_LABELS,
  GATEWAY_MCP_CREDENTIAL_SCOPE_OPTIONS,
  type GatewayMcpAuthHeaderPreset,
  type GatewayMcpAuthMethod,
  type GatewayMcpCredentialScope,
} from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_CAPABILITIES,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
  GATEWAY_MCP_SERVER_NAME_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import { formatGatewayMcpAuthHeaderPreview } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/formatGatewayMcpAuthHeaderPreview";
import { fromGatewayMcpAuthType } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/fromGatewayMcpAuthType";
import { isGatewayMcpBearerHeaderConfig } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/isGatewayMcpBearerHeaderConfig";
import { toGatewayMcpAuthType } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/toGatewayMcpAuthType";
import { getEnabledGatewayMcpCapabilities } from "@/src/features/ai-gateway/fns/getEnabledGatewayMcpCapabilities";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpCapability } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

type SectionKey = "server" | "auth" | "capabilities";

const DEFAULT_CUSTOM_HEADER_NAME = "X-API-Key";
const SERVER_SLUG_HINT =
  "URL-safe slug used in the gateway endpoint. Letters, numbers, hyphens, and underscores only (max 32 characters, no __).";
const CAPABILITY_OPTIONS = GATEWAY_MCP_CAPABILITIES.map((capability) => ({
  value: capability,
  label: GATEWAY_MCP_CAPABILITY_LABELS[capability],
}));

export type GatewayMcpServerFormFieldsProps = {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  endpointUrl: string;
  readOnly?: boolean;
  requiresSharedApiKey?: boolean;
  hasExistingSharedApiKey?: boolean;
  willClearUserCredentials?: boolean;
  errorMessage: string | null;
};

/** Shared numbered collapsible sections for adding and editing an MCP server. */
export function GatewayMcpServerFormFields({
  form,
  endpointUrl,
  readOnly = false,
  requiresSharedApiKey = true,
  hasExistingSharedApiKey = false,
  willClearUserCredentials = false,
  errorMessage,
}: GatewayMcpServerFormFieldsProps) {
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>(
    {
      server: true,
      auth: true,
      capabilities: true,
    },
  );
  const [headerPresetOverride, setHeaderPresetOverride] =
    useState<GatewayMcpAuthHeaderPreset | null>(null);

  const { copy, isCopied } = useCopyToClipboard();
  const watchedName = form.watch("name");
  const hasServerName = watchedName.trim().length > 0;
  const watchedAuthType = form.watch("authType");
  const watchedHeaderName = form.watch("authHeaderName");
  const watchedHeaderPrefix = form.watch("authHeaderPrefix");
  const watchedDisabledCapabilities = form.watch("disabledCapabilities");
  const enabledCapabilities = getEnabledGatewayMcpCapabilities(
    watchedDisabledCapabilities,
  );

  const { method: authMethod, scope: credentialScope } =
    fromGatewayMcpAuthType(watchedAuthType);
  const activeMethodOption =
    GATEWAY_MCP_AUTH_METHOD_OPTIONS.find(
      (option) => option.value === authMethod,
    ) ?? GATEWAY_MCP_AUTH_METHOD_OPTIONS[0]!;
  const activeScopeOption =
    GATEWAY_MCP_CREDENTIAL_SCOPE_OPTIONS.find(
      (option) => option.value === credentialScope,
    ) ?? GATEWAY_MCP_CREDENTIAL_SCOPE_OPTIONS[0]!;

  const derivedHeaderPreset: GatewayMcpAuthHeaderPreset =
    isGatewayMcpBearerHeaderConfig({
      headerName: watchedHeaderName,
      headerPrefix: watchedHeaderPrefix,
    })
      ? "bearer"
      : "custom";
  const headerPreset = headerPresetOverride ?? derivedHeaderPreset;
  const headerPreview = formatGatewayMcpAuthHeaderPreview({
    headerName: watchedHeaderName,
    headerPrefix: watchedHeaderPrefix,
  });

  const authSummary = GATEWAY_MCP_AUTH_LABELS[watchedAuthType];
  const capabilitiesSummary =
    enabledCapabilities.length > 0
      ? enabledCapabilities
          .map((capability) => GATEWAY_MCP_CAPABILITY_LABELS[capability])
          .join(", ")
      : "Nothing exposed";

  const handleToggleServer = (nextOpen: boolean) => {
    setOpenSections((current) => ({ ...current, server: nextOpen }));
  };

  const handleToggleAuth = (nextOpen: boolean) => {
    setOpenSections((current) => ({ ...current, auth: nextOpen }));
  };

  const handleToggleCapabilities = (nextOpen: boolean) => {
    setOpenSections((current) => ({ ...current, capabilities: nextOpen }));
  };

  const handleCopyEndpoint = async () => {
    try {
      await copy(endpointUrl);
    } catch {
      // Clipboard writes can be rejected when the browser denies permission.
    }
  };

  const handleAuthMethodChange = (value: string) => {
    const nextMethod: GatewayMcpAuthMethod =
      value === "API_KEY" ? "API_KEY" : "NONE";
    const nextAuthType = toGatewayMcpAuthType({
      method: nextMethod,
      scope: credentialScope,
    });
    form.setValue("authType", nextAuthType, {
      shouldDirty: true,
      shouldValidate: true,
    });
    if (nextMethod === "API_KEY" && !watchedHeaderName.trim()) {
      form.setValue("authHeaderName", GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME, {
        shouldDirty: true,
      });
      form.setValue(
        "authHeaderPrefix",
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        { shouldDirty: true },
      );
    }
    if (nextMethod === "NONE") {
      form.setValue("authHeaderValue", "", { shouldDirty: true });
    }
    form.trigger();
  };

  const handleCredentialScopeChange = (value: string) => {
    const nextScope: GatewayMcpCredentialScope =
      value === "USER" ? "USER" : "SHARED";
    form.setValue(
      "authType",
      toGatewayMcpAuthType({ method: "API_KEY", scope: nextScope }),
      { shouldDirty: true, shouldValidate: true },
    );
    if (nextScope === "USER") {
      form.setValue("authHeaderValue", "", { shouldDirty: true });
    }
    form.trigger();
  };

  const handleHeaderPresetChange = (value: string) => {
    const nextPreset: GatewayMcpAuthHeaderPreset =
      value === "custom" ? "custom" : "bearer";
    setHeaderPresetOverride(nextPreset);
    if (nextPreset === "bearer") {
      form.setValue("authHeaderName", GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME, {
        shouldDirty: true,
        shouldValidate: true,
      });
      form.setValue(
        "authHeaderPrefix",
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        { shouldDirty: true, shouldValidate: true },
      );
    } else if (
      isGatewayMcpBearerHeaderConfig({
        headerName: watchedHeaderName,
        headerPrefix: watchedHeaderPrefix,
      })
    ) {
      form.setValue("authHeaderName", DEFAULT_CUSTOM_HEADER_NAME, {
        shouldDirty: true,
        shouldValidate: true,
      });
      form.setValue("authHeaderPrefix", "", {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
    form.trigger();
  };

  return (
    <div className="flex flex-col">
      <Stepper
        number={1}
        title="Server"
        size="md"
        open={openSections.server}
        onOpenChange={handleToggleServer}
      >
        <div className="flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-1.5">
            <CustomTooltip
              content={<div className="max-w-xs">{SERVER_SLUG_HINT}</div>}
            >
              {({ getTriggerProps }) => (
                <FormField
                  control={form.control}
                  name="name"
                  label="Name"
                  required
                  registerLabelTooltip={getTriggerProps}
                >
                  {({
                    id,
                    inputDescribedById,
                    error,
                    value,
                    onChange,
                    onBlur,
                  }) => (
                    <Input
                      id={id}
                      aria-describedby={inputDescribedById}
                      aria-invalid={Boolean(error)}
                      placeholder="github"
                      maxLength={GATEWAY_MCP_SERVER_NAME_MAX_LENGTH}
                      value={value}
                      onChange={(event) => onChange(event.target.value)}
                      onBlur={onBlur}
                      disabled={readOnly}
                      error={Boolean(error)}
                      noCapture
                    />
                  )}
                </FormField>
              )}
            </CustomTooltip>
            <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
              <span>Gateway endpoint:</span>
              <span className="ph-no-capture inline-flex max-w-full min-w-0">
                <Badge color="filled" size="sm" text={endpointUrl} />
              </span>
              {hasServerName ? (
                <Tooltip label={isCopied ? "Copied" : "Copy endpoint"}>
                  {({ getTriggerProps }) => (
                    <IconButton
                      {...getTriggerProps()}
                      icon={isCopied ? Check : Copy}
                      label={isCopied ? "Copied endpoint" : "Copy endpoint"}
                      variant="toolbar"
                      size="sm"
                      onClick={handleCopyEndpoint}
                    />
                  )}
                </Tooltip>
              ) : null}
            </div>
          </div>

          <FormField
            control={form.control}
            name="url"
            label="Server URL"
            required
            description="Remote Streamable HTTP MCP endpoint the gateway forwards to."
          >
            {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
              <Input
                id={id}
                aria-describedby={inputDescribedById}
                aria-invalid={Boolean(error)}
                placeholder="https://mcp.example.com/mcp"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onBlur={onBlur}
                disabled={readOnly}
                error={Boolean(error)}
                noCapture
              />
            )}
          </FormField>
        </div>
      </Stepper>

      <Stepper
        number={2}
        title="Authentication"
        size="md"
        open={openSections.auth}
        onOpenChange={handleToggleAuth}
        headerEnd={
          openSections.auth ? undefined : (
            <span
              className="text-muted-foreground truncate text-xs"
              title={authSummary}
            >
              {authSummary}
            </span>
          )
        }
      >
        <div className="flex flex-col gap-4 pt-2">
          <div className="flex flex-col gap-2">
            <span className="text-foreground text-sm font-bold">Method</span>
            <Tabs
              value={authMethod}
              activationMode="manual"
              onValueChange={handleAuthMethodChange}
            >
              <Tabs.List
                variant="inset"
                size="md"
                aria-label="Authentication method"
              >
                {GATEWAY_MCP_AUTH_METHOD_OPTIONS.map((option) => (
                  <Tabs.Trigger
                    key={option.value}
                    value={option.value}
                    label={option.label}
                    disabled={readOnly}
                  />
                ))}
              </Tabs.List>
            </Tabs>
            <p className="text-muted-foreground text-xs">
              {activeMethodOption.description}
            </p>
          </div>

          {authMethod === "API_KEY" ? (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-foreground text-sm font-bold">
                  Credentials
                </span>
                <Tabs
                  value={credentialScope}
                  activationMode="manual"
                  onValueChange={handleCredentialScopeChange}
                >
                  <Tabs.List
                    variant="inset"
                    size="md"
                    aria-label="Credential scope"
                  >
                    {GATEWAY_MCP_CREDENTIAL_SCOPE_OPTIONS.map((option) => (
                      <Tabs.Trigger
                        key={option.value}
                        value={option.value}
                        label={option.label}
                        disabled={readOnly}
                      />
                    ))}
                  </Tabs.List>
                </Tabs>
                <p className="text-muted-foreground text-xs">
                  {activeScopeOption.description}
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-foreground text-sm font-bold">
                  Header format
                </span>
                <Tabs
                  value={headerPreset}
                  activationMode="manual"
                  onValueChange={handleHeaderPresetChange}
                >
                  <Tabs.List
                    variant="inset"
                    size="md"
                    aria-label="Header format"
                  >
                    {GATEWAY_MCP_AUTH_HEADER_PRESET_OPTIONS.map((option) => (
                      <Tabs.Trigger
                        key={option.value}
                        value={option.value}
                        label={option.label}
                        disabled={readOnly}
                      />
                    ))}
                  </Tabs.List>
                </Tabs>

                {headerPreset === "custom" ? (
                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                    <FormField
                      control={form.control}
                      name="authHeaderName"
                      label="Header name"
                      required
                    >
                      {({
                        id,
                        inputDescribedById,
                        error,
                        value,
                        onChange,
                        onBlur,
                      }) => (
                        <Input
                          id={id}
                          aria-describedby={inputDescribedById}
                          aria-invalid={Boolean(error)}
                          placeholder={DEFAULT_CUSTOM_HEADER_NAME}
                          maxLength={GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH}
                          value={value}
                          onChange={(event) => onChange(event.target.value)}
                          onBlur={onBlur}
                          disabled={readOnly}
                          error={Boolean(error)}
                          noCapture
                        />
                      )}
                    </FormField>

                    <FormField
                      control={form.control}
                      name="authHeaderPrefix"
                      label="Value prefix"
                      description="Optional token prefix before the key."
                    >
                      {({
                        id,
                        inputDescribedById,
                        error,
                        value,
                        onChange,
                        onBlur,
                      }) => (
                        <Input
                          id={id}
                          aria-describedby={inputDescribedById}
                          aria-invalid={Boolean(error)}
                          placeholder="None"
                          maxLength={GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH}
                          value={value}
                          onChange={(event) => onChange(event.target.value)}
                          onBlur={onBlur}
                          disabled={readOnly}
                          error={Boolean(error)}
                          noCapture
                        />
                      )}
                    </FormField>
                  </div>
                ) : null}

                <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                  <span>Sent upstream as:</span>
                  <span className="ph-no-capture inline-flex max-w-full min-w-0">
                    <Badge color="filled" size="sm" text={headerPreview} />
                  </span>
                </div>
              </div>

              {watchedAuthType === "API_KEY_SHARED" ? (
                <SharedApiKeyField
                  form={form}
                  readOnly={readOnly}
                  requiresSharedApiKey={requiresSharedApiKey}
                  hasExistingSharedApiKey={hasExistingSharedApiKey}
                />
              ) : null}
            </>
          ) : null}

          {willClearUserCredentials ? (
            <Banner variant="warning">
              Changing authentication or the server URL origin removes all
              stored user API keys for this server.
            </Banner>
          ) : null}
        </div>
      </Stepper>

      <Stepper
        number={3}
        title="Capabilities"
        size="md"
        open={openSections.capabilities}
        onOpenChange={handleToggleCapabilities}
        headerEnd={
          openSections.capabilities ? undefined : (
            <span
              className="text-muted-foreground truncate text-xs"
              title={capabilitiesSummary}
            >
              {capabilitiesSummary}
            </span>
          )
        }
      >
        <div className="pt-2">
          <FormField
            control={form.control}
            name="disabledCapabilities"
            label="Expose"
            description="Disabled capabilities are dropped from list responses and blocked on call."
          >
            {({ id, inputDescribedById, error, value, onChange }) => {
              const enabledValue = getEnabledGatewayMcpCapabilities(value);
              const handleEnabledChange = (enabled: GatewayMcpCapability[]) => {
                const enabledSet = new Set(enabled);
                onChange(
                  GATEWAY_MCP_CAPABILITIES.filter(
                    (capability) => !enabledSet.has(capability),
                  ),
                );
              };

              return (
                <MultiSelectTagInput<GatewayMcpCapability>
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  value={enabledValue}
                  options={CAPABILITY_OPTIONS}
                  onValueChange={handleEnabledChange}
                  placeholder="Select capabilities"
                  searchPlaceholder="Search capabilities"
                  emptyMessage="No capabilities found."
                  selectAllLabel="Select all"
                  disabled={readOnly}
                  error={Boolean(error)}
                />
              );
            }}
          </FormField>
        </div>
      </Stepper>

      {errorMessage ? (
        <div className="pt-4">
          <Banner variant="error">{errorMessage}</Banner>
        </div>
      ) : null}
    </div>
  );
}

function SharedApiKeyField({
  form,
  readOnly,
  requiresSharedApiKey,
  hasExistingSharedApiKey,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  requiresSharedApiKey: boolean;
  hasExistingSharedApiKey: boolean;
}) {
  if (readOnly) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <span className="text-foreground font-bold">API key</span>
        <Badge
          color={hasExistingSharedApiKey ? "success" : "filled"}
          size="sm"
          text={hasExistingSharedApiKey ? "Configured" : "Not configured"}
        />
      </div>
    );
  }

  const placeholder =
    hasExistingSharedApiKey && !requiresSharedApiKey
      ? "Leave blank to keep existing API key"
      : "Enter API key";

  const description =
    hasExistingSharedApiKey && !requiresSharedApiKey
      ? "Stored encrypted and never shown again. Enter a new value to rotate."
      : "Stored encrypted and injected by the gateway for all users.";

  return (
    <FormField
      control={form.control}
      name="authHeaderValue"
      label="API key"
      required={requiresSharedApiKey}
      description={description}
    >
      {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
        <div className="ph-no-capture">
          <PasswordInput
            id={id}
            aria-describedby={inputDescribedById}
            aria-invalid={Boolean(error)}
            autoComplete="new-password"
            placeholder={placeholder}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onBlur={onBlur}
            error={Boolean(error)}
          />
        </div>
      )}
    </FormField>
  );
}
