import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { ArrowUpRight } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { GATEWAY_MCP_AUTH_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
  GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH,
  GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type {
  GatewayMcpAuthType,
  GatewayMcpOAuthRegistrationMode,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const DEFAULT_CUSTOM_HEADER_NAME = "X-API-Key";
const AUTH_FIELD_NAMES = [
  "authHeaderName",
  "authHeaderPrefix",
  "authHeaderValue",
  "oauthClientId",
  "oauthClientSecret",
  "oauthScopes",
] as const;

const METHOD_OPTIONS = [
  {
    value: "NONE",
    label: "Public",
    description: "Public server, no credentials sent.",
  },
  {
    value: "API_KEY",
    label: "API key",
    description: "Send a static token or custom header to the upstream server.",
  },
  {
    value: "OAUTH",
    label: "OAuth",
    description:
      "Authenticate via OAuth 2.1 (PKCE) with automatic token refresh.",
  },
] as const;

const CREDENTIAL_SCOPE_OPTIONS = [
  {
    value: "API_KEY_USER",
    label: "Per user",
    description:
      "Each user enters their own API key in Connect before calling this server.",
  },
  {
    value: "API_KEY_SHARED",
    label: "Shared",
    description:
      "An admin enters one API key that the gateway injects for all users.",
  },
] as const;

const OAUTH_SCOPE_OPTIONS = [
  {
    value: "OAUTH_USER",
    label: "Per user",
    description:
      "Each user signs in with their own account in Connect before calling this server.",
  },
  {
    value: "OAUTH_SHARED",
    label: "Shared",
    description:
      "An admin signs in once via OAuth and the gateway injects the access token for all users.",
  },
] as const;

const OAUTH_REGISTRATION_OPTIONS = [
  {
    value: "automatic",
    label: "Automatic",
    description:
      "Discovers server metadata and uses Client ID Metadata Documents or Dynamic Client Registration.",
  },
  {
    value: "static",
    label: "Pre-registered",
    description: "Use an OAuth app you registered with the upstream provider.",
  },
] as const;

const HEADER_FORMAT_OPTIONS = [
  { value: "bearer", label: "Bearer token" },
  { value: "custom", label: "Custom header" },
] as const;

export type SharedOAuthConnectionControl = {
  isConnected: boolean;
  tokenExpiresAt: string | null;
  authorizeHref: string;
  isDisconnecting: boolean;
  isFormDirty: boolean;
  statusNotice?: { type: "success" | "error"; message: string } | null;
  onDisconnect: () => Promise<void> | void;
};

export function McpServerAuthSection({
  form,
  readOnly,
  requiresSharedApiKey,
  hasExistingSharedApiKey,
  hasExistingOAuthClientSecret,
  oauthCallbackUrl,
  sharedOAuthConnection,
  willClearUserCredentials,
  willClearSharedOAuth,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  requiresSharedApiKey: boolean;
  hasExistingSharedApiKey: boolean;
  hasExistingOAuthClientSecret: boolean;
  oauthCallbackUrl?: string;
  sharedOAuthConnection?: SharedOAuthConnectionControl;
  willClearUserCredentials: boolean;
  willClearSharedOAuth: boolean;
}) {
  const [open, setOpen] = useState(true);
  const authType = form.watch("authType");
  const headerName = form.watch("authHeaderName");
  const headerPrefix = form.watch("authHeaderPrefix");

  const isApiKey = authType === "API_KEY_SHARED" || authType === "API_KEY_USER";
  const isOAuth = authType === "OAUTH_SHARED" || authType === "OAUTH_USER";
  const methodValue = resolveMethodValue(authType);
  const authSummary = GATEWAY_MCP_AUTH_LABELS[authType];
  const isBearerConfig =
    headerName.trim().toLowerCase() ===
      GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME.toLowerCase() &&
    headerPrefix.trim() === GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX;
  const headerFormat = isBearerConfig ? "bearer" : "custom";
  const previewName = headerName.trim() || GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME;
  const previewPrefix = headerPrefix.trim();
  const headerPreview = previewPrefix
    ? `${previewName}: ${previewPrefix} ••••••••`
    : `${previewName}: ••••••••`;
  const canKeepExisting = hasExistingSharedApiKey && !requiresSharedApiKey;

  const handleMethodChange = (value: string) => {
    let nextAuthType: GatewayMcpAuthType = "NONE";
    if (value === "API_KEY") nextAuthType = "API_KEY_USER";
    else if (value === "OAUTH") nextAuthType = "OAUTH_USER";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    if (
      (nextAuthType === "API_KEY_USER" || nextAuthType === "API_KEY_SHARED") &&
      !form.getValues("authHeaderName").trim()
    ) {
      form.setValue("authHeaderName", GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME, {
        shouldDirty: true,
      });
      form.setValue(
        "authHeaderPrefix",
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        { shouldDirty: true },
      );
    }
    if (nextAuthType !== "API_KEY_SHARED") {
      form.setValue("authHeaderValue", "", { shouldDirty: true });
    }
    form.clearErrors([...AUTH_FIELD_NAMES]);
  };

  const handleScopeChange = (value: string) => {
    const nextAuthType: GatewayMcpAuthType =
      value === "API_KEY_USER" ? "API_KEY_USER" : "API_KEY_SHARED";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    if (nextAuthType === "API_KEY_USER") {
      form.setValue("authHeaderValue", "", { shouldDirty: true });
    }
    form.clearErrors([...AUTH_FIELD_NAMES]);
  };

  const handleHeaderFormatChange = (value: string) => {
    if (value === "custom") {
      if (isBearerConfig) {
        form.setValue("authHeaderName", DEFAULT_CUSTOM_HEADER_NAME, {
          shouldDirty: true,
        });
        form.setValue("authHeaderPrefix", "", { shouldDirty: true });
      }
    } else {
      form.setValue("authHeaderName", GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME, {
        shouldDirty: true,
      });
      form.setValue(
        "authHeaderPrefix",
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        { shouldDirty: true },
      );
    }
    form.clearErrors(["authHeaderName", "authHeaderPrefix"]);
  };

  return (
    <Stepper
      number={2}
      title="Authentication"
      size="md"
      open={open}
      onOpenChange={setOpen}
      headerEnd={
        open ? undefined : (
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
        <TabSelectField
          label="Method"
          ariaLabel="Authentication method"
          value={methodValue}
          options={METHOD_OPTIONS}
          disabled={readOnly}
          onChange={handleMethodChange}
        />

        {isApiKey ? (
          <>
            <TabSelectField
              label="Credentials"
              ariaLabel="Credential scope"
              value={authType}
              options={CREDENTIAL_SCOPE_OPTIONS}
              disabled={readOnly}
              onChange={handleScopeChange}
            />

            <div className="flex flex-col gap-2">
              <TabSelectField
                label="Header format"
                ariaLabel="Header format"
                value={headerFormat}
                options={HEADER_FORMAT_OPTIONS}
                disabled={readOnly}
                onChange={handleHeaderFormatChange}
              />

              {headerFormat === "custom" ? (
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                  <Form.InputField
                    control={form.control}
                    name="authHeaderName"
                    label="Header name"
                    required
                    placeholder={DEFAULT_CUSTOM_HEADER_NAME}
                    maxLength={GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH}
                    disabled={readOnly}
                    noCapture
                  />

                  <Form.InputField
                    control={form.control}
                    name="authHeaderPrefix"
                    label="Value prefix"
                    description="Optional token prefix before the key."
                    placeholder="None"
                    maxLength={GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH}
                    disabled={readOnly}
                    noCapture
                  />
                </div>
              ) : null}

              <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                <span>Sent upstream as:</span>
                <span className="ph-no-capture inline-flex max-w-full min-w-0">
                  <Badge color="filled" size="sm" text={headerPreview} />
                </span>
              </div>
            </div>

            {authType === "API_KEY_SHARED" ? (
              <SharedApiKeyField
                form={form}
                readOnly={readOnly}
                requiresSharedApiKey={requiresSharedApiKey}
                canKeepExisting={canKeepExisting}
                hasExistingSharedApiKey={hasExistingSharedApiKey}
              />
            ) : null}
          </>
        ) : null}

        {isOAuth ? (
          <OAuthFields
            form={form}
            authType={authType}
            readOnly={readOnly}
            hasExistingClientSecret={hasExistingOAuthClientSecret}
            oauthCallbackUrl={oauthCallbackUrl}
            sharedOAuthConnection={sharedOAuthConnection}
          />
        ) : null}

        {willClearUserCredentials ? (
          <Banner variant="warning">
            Changing authentication, the OAuth client, or the server URL origin
            removes all stored user credentials for this server.
          </Banner>
        ) : null}

        {willClearSharedOAuth ? (
          <Banner variant="warning">
            Changing authentication, the OAuth client, or the server URL origin
            disconnects the organization&apos;s stored OAuth connection.
          </Banner>
        ) : null}
      </div>
    </Stepper>
  );
}

function OAuthFields({
  form,
  authType,
  readOnly,
  hasExistingClientSecret,
  oauthCallbackUrl,
  sharedOAuthConnection,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  authType: "OAUTH_SHARED" | "OAUTH_USER";
  readOnly: boolean;
  hasExistingClientSecret: boolean;
  oauthCallbackUrl?: string;
  sharedOAuthConnection?: SharedOAuthConnectionControl;
}) {
  const registrationMode = form.watch("oauthRegistrationMode");

  const handleOAuthScopeChange = (value: string) => {
    const nextAuthType: GatewayMcpAuthType =
      value === "OAUTH_SHARED" ? "OAUTH_SHARED" : "OAUTH_USER";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    form.clearErrors(["oauthClientId", "oauthClientSecret", "oauthScopes"]);
  };

  const handleRegistrationModeChange = (value: string) => {
    const nextMode: GatewayMcpOAuthRegistrationMode =
      value === "static" ? "static" : "automatic";
    form.setValue("oauthRegistrationMode", nextMode, { shouldDirty: true });
    if (nextMode === "automatic") {
      form.setValue("oauthClientSecret", "", { shouldDirty: true });
    }
    form.clearErrors(["oauthClientId", "oauthClientSecret"]);
  };

  return (
    <>
      <TabSelectField
        label="Credentials"
        ariaLabel="OAuth credential scope"
        value={authType}
        options={OAUTH_SCOPE_OPTIONS}
        disabled={readOnly}
        onChange={handleOAuthScopeChange}
      />

      <TabSelectField
        label="Client registration"
        ariaLabel="OAuth client registration mode"
        value={registrationMode}
        options={OAUTH_REGISTRATION_OPTIONS}
        disabled={readOnly}
        onChange={handleRegistrationModeChange}
      />

      {registrationMode === "static" ? (
        <div className="flex flex-col gap-3">
          {oauthCallbackUrl ? (
            <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
              <span>Callback URL:</span>
              <span className="ph-no-capture inline-flex max-w-full min-w-0">
                <Badge color="filled" size="sm" text={oauthCallbackUrl} />
              </span>
              <CopyIconButton
                value={oauthCallbackUrl}
                tooltipLabel="Copy callback URL"
              />
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Form.InputField
              control={form.control}
              name="oauthClientId"
              label="Client ID"
              required
              placeholder="Enter OAuth client ID"
              maxLength={GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH}
              disabled={readOnly}
              noCapture
            />

            {readOnly ? (
              <div className="flex flex-col justify-center gap-1 text-xs">
                <span className="text-foreground font-bold">Client secret</span>
                <Badge
                  color={hasExistingClientSecret ? "success" : "filled"}
                  size="sm"
                  text={
                    hasExistingClientSecret ? "Configured" : "Not configured"
                  }
                />
              </div>
            ) : (
              <div className="ph-no-capture">
                <Form.PasswordInputField
                  control={form.control}
                  name="oauthClientSecret"
                  label="Client secret"
                  description={
                    hasExistingClientSecret
                      ? "Stored encrypted. Leave blank to keep existing secret."
                      : "Optional for public PKCE clients."
                  }
                  autoComplete="new-password"
                  placeholder={
                    hasExistingClientSecret
                      ? "Leave blank to keep existing secret"
                      : "Optional"
                  }
                />
              </div>
            )}
          </div>
        </div>
      ) : null}

      <Form.InputField
        control={form.control}
        name="oauthScopes"
        label="Scopes"
        description="Optional space-separated scopes. Leave empty to use server defaults."
        placeholder="Leave empty to use server defaults"
        maxLength={GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH}
        disabled={readOnly}
        noCapture
      />

      {authType === "OAUTH_SHARED" && sharedOAuthConnection ? (
        <SharedOAuthConnectionSection
          connection={sharedOAuthConnection}
          readOnly={readOnly}
        />
      ) : null}
    </>
  );
}

function SharedOAuthConnectionSection({
  connection,
  readOnly,
}: {
  connection: SharedOAuthConnectionControl;
  readOnly: boolean;
}) {
  const expiryLabel = formatExpiryLabel(connection.tokenExpiresAt);
  const connectLabel = connection.isConnected
    ? "Reconnect"
    : "Connect with OAuth";
  const connectVariant = connection.isConnected ? "outline" : "primary";

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-foreground text-sm font-bold">
            Organization OAuth connection
          </span>
          <Badge
            color={connection.isConnected ? "success" : "filled"}
            size="sm"
            text={connection.isConnected ? "Connected" : "Not connected"}
          />
          {connection.isConnected && expiryLabel ? (
            <span className="text-muted-foreground text-xs">{expiryLabel}</span>
          ) : null}
        </div>

        {!readOnly ? (
          <div className="flex items-center gap-2">
            {connection.isFormDirty ? (
              <DisabledActionTooltip label="Save your changes before connecting OAuth.">
                <Button
                  type="button"
                  size="sm"
                  variant={connectVariant}
                  icon={ArrowUpRight}
                  text={connectLabel}
                  disabled
                />
              </DisabledActionTooltip>
            ) : (
              <Button
                size="sm"
                variant={connectVariant}
                icon={ArrowUpRight}
                text={connectLabel}
                href={connection.authorizeHref}
              />
            )}

            {connection.isConnected ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                text="Disconnect"
                loading={connection.isDisconnecting}
                disabled={connection.isDisconnecting}
                onClick={() => {
                  connection.onDisconnect();
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {connection.statusNotice ? (
        <Banner
          variant={
            connection.statusNotice.type === "success" ? "info" : "error"
          }
        >
          {connection.statusNotice.message}
        </Banner>
      ) : null}
    </div>
  );
}

function SharedApiKeyField({
  form,
  readOnly,
  requiresSharedApiKey,
  canKeepExisting,
  hasExistingSharedApiKey,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  requiresSharedApiKey: boolean;
  canKeepExisting: boolean;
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

  return (
    <div className="ph-no-capture">
      <Form.PasswordInputField
        control={form.control}
        name="authHeaderValue"
        label="API key"
        required={requiresSharedApiKey}
        description={
          canKeepExisting
            ? "Stored encrypted and never shown again. Enter a new value to rotate."
            : "Stored encrypted and injected by the gateway for all users."
        }
        autoComplete="new-password"
        placeholder={
          canKeepExisting
            ? "Leave blank to keep existing API key"
            : "Enter API key"
        }
      />
    </div>
  );
}

function TabSelectField({
  label,
  ariaLabel,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  value: string;
  options: ReadonlyArray<{
    value: string;
    label: string;
    description?: string;
  }>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const description = options.find((o) => o.value === value)?.description;

  return (
    <FormField label={label} description={description}>
      {({ id, inputDescribedById }) => (
        <div id={id} aria-describedby={inputDescribedById}>
          <Tabs value={value} activationMode="manual" onValueChange={onChange}>
            <Tabs.List variant="inset" size="md" aria-label={ariaLabel}>
              {options.map((option) => (
                <Tabs.Trigger
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  disabled={disabled}
                />
              ))}
            </Tabs.List>
          </Tabs>
        </div>
      )}
    </FormField>
  );
}

function resolveMethodValue(authType: GatewayMcpAuthType): string {
  if (authType === "OAUTH_SHARED" || authType === "OAUTH_USER") return "OAUTH";
  if (authType === "API_KEY_SHARED" || authType === "API_KEY_USER") {
    return "API_KEY";
  }
  return "NONE";
}

function formatExpiryLabel(isoTimestamp: string | null): string | null {
  if (!isoTimestamp) return null;
  const parsed = new Date(isoTimestamp);
  return Number.isNaN(parsed.getTime())
    ? null
    : `Token expires ${parsed.toLocaleString()}`;
}
