import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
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
import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";

const DEFAULT_CUSTOM_HEADER_NAME = "X-API-Key";
const AUTH_FIELD_NAMES = [
  "authHeaderName",
  "authHeaderPrefix",
  "authHeaderValue",
  "oauthTokenUrl",
  "oauthClientId",
  "oauthClientSecret",
  "oauthScopes",
] as const;

const METHOD_OPTIONS = [
  {
    value: "NONE",
    label: "None",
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
    description: "Authenticate via an OAuth 2.0 server.",
  },
] as const;

const API_KEY_SCOPE_OPTIONS = [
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
      "Uses OAuth authorization code with PKCE. Each user signs in with their own account.",
  },
  {
    value: "OAUTH_CLIENT_CREDENTIALS",
    label: "Shared",
    description:
      "Uses OAuth client credentials (machine-to-machine, no user login).",
  },
] as const;

const HEADER_FORMAT_OPTIONS = [
  { value: "bearer", label: "Bearer token" },
  { value: "custom", label: "Custom header" },
] as const;

export function McpServerAuthSection({
  form,
  readOnly,
  isEditMode = false,
  requiresSharedApiKey,
  requiresOAuthClientSecret,
  hasExistingSharedApiKey,
  hasExistingOAuthClientSecret,
  oauthCallbackUrl,
  willClearUserCredentials,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  isEditMode?: boolean;
  requiresSharedApiKey: boolean;
  requiresOAuthClientSecret: boolean;
  hasExistingSharedApiKey: boolean;
  hasExistingOAuthClientSecret: boolean;
  oauthCallbackUrl?: string;
  willClearUserCredentials: boolean;
}) {
  const [open, setOpen] = useState(true);
  const authType = form.watch("authType");
  const headerName = form.watch("authHeaderName");
  const headerPrefix = form.watch("authHeaderPrefix");
  const isAutomaticOAuth = form.watch("oauthRegistrationMode") === "automatic";

  const isApiKey = authType === "API_KEY_SHARED" || authType === "API_KEY_USER";
  const isOAuth =
    authType === "OAUTH_USER" || authType === "OAUTH_CLIENT_CREDENTIALS";
  const isSharedOAuth = authType === "OAUTH_CLIENT_CREDENTIALS";
  const showOAuthClientFields = isSharedOAuth || !isAutomaticOAuth;
  const callbackUrlDescription = isAutomaticOAuth
    ? "Some providers require an admin to allow this URL before users can connect."
    : "Register this redirect URI in your OAuth provider.";
  const canKeepOAuthSecret =
    hasExistingOAuthClientSecret &&
    (!isSharedOAuth || !requiresOAuthClientSecret);
  const methodValue = resolveMethodValue(isOAuth, isApiKey);
  const isBearerConfig =
    headerName.trim().toLowerCase() ===
      GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME.toLowerCase() &&
    headerPrefix.trim() === GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX;
  const previewName = headerName.trim() || GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME;
  const previewPrefix = headerPrefix.trim();
  const headerPreview = previewPrefix
    ? `${previewName}: ${previewPrefix} ••••••••`
    : `${previewName}: ••••••••`;
  const canKeepExistingApiKey =
    hasExistingSharedApiKey && !requiresSharedApiKey;

  const setAuthType = (next: GatewayMcpAuthType) => {
    form.setValue("authType", next, { shouldDirty: true });
    if (next === "API_KEY_USER" && !form.getValues("authHeaderName").trim()) {
      form.setValue("authHeaderName", GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME, {
        shouldDirty: true,
      });
      form.setValue(
        "authHeaderPrefix",
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        { shouldDirty: true },
      );
    }
    if (next !== "API_KEY_SHARED") {
      form.setValue("authHeaderValue", "", { shouldDirty: true });
    }
    form.clearErrors([...AUTH_FIELD_NAMES]);
  };

  const handleHeaderFormatChange = (value: string) => {
    if (value === "custom" && isBearerConfig) {
      form.setValue("authHeaderName", DEFAULT_CUSTOM_HEADER_NAME, {
        shouldDirty: true,
      });
      form.setValue("authHeaderPrefix", "", { shouldDirty: true });
    } else if (value === "bearer") {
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

  const readOnlyDisabled = readOnly
    ? { disabledReason: "Only organization admins can change server settings." }
    : false;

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
            title={GATEWAY_MCP_AUTH_LABELS[authType]}
          >
            {GATEWAY_MCP_AUTH_LABELS[authType]}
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
          disabled={
            isEditMode
              ? {
                  disabledReason:
                    "Authentication method cannot be changed after creation. Delete and recreate the server to change it.",
                }
              : readOnlyDisabled
          }
          onChange={(v) => {
            if (v === "API_KEY") setAuthType("API_KEY_USER");
            else if (v === "OAUTH") setAuthType("OAUTH_USER");
            else setAuthType("NONE");
          }}
        />

        {isApiKey ? (
          <>
            <TabSelectField
              label="Credentials"
              ariaLabel="API key credential scope"
              value={authType}
              options={API_KEY_SCOPE_OPTIONS}
              disabled={
                isEditMode
                  ? {
                      disabledReason:
                        "Credential scope cannot be changed after creation. Delete and recreate the server to change it.",
                    }
                  : readOnlyDisabled
              }
              onChange={(v) => setAuthType(v as GatewayMcpAuthType)}
            />
            <TabSelectField
              label="Header format"
              ariaLabel="Header format"
              value={isBearerConfig ? "bearer" : "custom"}
              options={HEADER_FORMAT_OPTIONS}
              disabled={readOnlyDisabled}
              onChange={handleHeaderFormatChange}
            />
            {!isBearerConfig ? (
              <>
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
              </>
            ) : null}
            <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
              <span>Sent upstream as:</span>
              <span className="ph-no-capture inline-flex max-w-full min-w-0">
                <Badge color="filled" size="sm" text={headerPreview} />
              </span>
            </div>
            {authType === "API_KEY_SHARED" ? (
              <SecretField
                form={form}
                name="authHeaderValue"
                label="API key"
                readOnly={readOnly}
                required={requiresSharedApiKey}
                hasExisting={hasExistingSharedApiKey}
                description={
                  canKeepExistingApiKey
                    ? "Stored encrypted and never shown again. Enter a new value to rotate."
                    : "Stored encrypted and injected by the gateway for all users."
                }
                placeholder={
                  canKeepExistingApiKey
                    ? "Leave blank to keep existing API key"
                    : "Enter API key"
                }
              />
            ) : null}
          </>
        ) : null}

        {isOAuth ? (
          <>
            <TabSelectField
              label="Credentials"
              ariaLabel="OAuth credential scope"
              value={authType}
              options={OAUTH_SCOPE_OPTIONS}
              disabled={
                isEditMode
                  ? {
                      disabledReason:
                        "Credential scope cannot be changed after creation. Delete and recreate the server to change it.",
                    }
                  : readOnlyDisabled
              }
              onChange={(v) => setAuthType(v as GatewayMcpAuthType)}
            />

            {!isSharedOAuth ? (
              <FormField
                label="Client"
                description="Registers Langfuse as a client via metadata document or dynamic client registration. Turn off to use a client you registered yourself."
              >
                {({ id, inputDescribedById }) => (
                  <div className="flex items-center gap-2.5 pt-0.5">
                    <Switch
                      id={id}
                      aria-describedby={inputDescribedById}
                      checked={isAutomaticOAuth}
                      disabled={readOnly}
                      onCheckedChange={(checked) => {
                        form.setValue(
                          "oauthRegistrationMode",
                          checked ? "automatic" : "static",
                          { shouldDirty: true },
                        );
                        if (checked) {
                          form.setValue("oauthClientSecret", "", {
                            shouldDirty: true,
                          });
                        }
                        form.clearErrors([
                          "oauthClientId",
                          "oauthClientSecret",
                        ]);
                      }}
                    />
                    <label htmlFor={id} className="text-foreground text-sm">
                      Discover automatically
                    </label>
                  </div>
                )}
              </FormField>
            ) : null}

            {!isSharedOAuth && oauthCallbackUrl ? (
              <FormField
                label="Callback URL"
                description={callbackUrlDescription}
              >
                {({ id, inputDescribedById }) => (
                  <div className="flex items-center gap-1.5">
                    <div className="min-w-0 flex-1">
                      <DisabledActionTooltip
                        label={`Managed by Langfuse. ${callbackUrlDescription}`}
                        isFullWidth
                      >
                        <Input
                          id={id}
                          aria-describedby={inputDescribedById}
                          value={oauthCallbackUrl}
                          disabled
                          noCapture
                        />
                      </DisabledActionTooltip>
                    </div>
                    <CopyIconButton
                      value={oauthCallbackUrl}
                      tooltipLabel="Copy callback URL"
                    />
                  </div>
                )}
              </FormField>
            ) : null}

            {showOAuthClientFields ? (
              <>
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
                <SecretField
                  form={form}
                  name="oauthClientSecret"
                  label="Client secret"
                  readOnly={readOnly}
                  required={requiresOAuthClientSecret}
                  hasExisting={hasExistingOAuthClientSecret}
                  description={getOAuthSecretDescription(
                    isSharedOAuth,
                    canKeepOAuthSecret,
                  )}
                  placeholder={getOAuthSecretPlaceholder(
                    isSharedOAuth,
                    canKeepOAuthSecret,
                  )}
                />
              </>
            ) : null}

            {isSharedOAuth ? (
              <Form.InputField
                control={form.control}
                name="oauthTokenUrl"
                label="Token URL"
                required
                description={
                  isEditMode
                    ? "Token URL cannot be changed after creation."
                    : "OAuth 2.0 token endpoint for client credentials grants."
                }
                placeholder="https://auth.example.com/oauth/token"
                disabled={readOnly || isEditMode}
                noCapture
              />
            ) : null}

            <Form.InputField
              control={form.control}
              name="oauthScopes"
              label="Scopes (optional)"
              placeholder="Leave empty to use server defaults"
              maxLength={GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH}
              disabled={readOnly}
              noCapture
            />
          </>
        ) : null}

        {willClearUserCredentials ? (
          <Banner variant="warning">
            Changing the OAuth client or scopes removes all stored user
            credentials for this server.
          </Banner>
        ) : null}
      </div>
    </Stepper>
  );
}

function resolveMethodValue(
  isOAuth: boolean,
  isApiKey: boolean,
): "NONE" | "API_KEY" | "OAUTH" {
  if (isOAuth) return "OAUTH";
  if (isApiKey) return "API_KEY";
  return "NONE";
}

function getOAuthSecretDescription(
  isShared: boolean,
  canKeepSecret: boolean,
): string {
  if (canKeepSecret) {
    return "Stored encrypted. Leave blank to keep existing secret.";
  }
  return isShared
    ? "Stored encrypted and used to request machine-to-machine tokens."
    : "Optional for public PKCE clients.";
}

function getOAuthSecretPlaceholder(
  isShared: boolean,
  canKeepSecret: boolean,
): string {
  if (canKeepSecret) return "Leave blank to keep existing secret";
  return isShared ? "Enter OAuth client secret" : "Optional";
}

function SecretField({
  form,
  name,
  label,
  readOnly,
  required,
  hasExisting,
  description,
  placeholder,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  name: "authHeaderValue" | "oauthClientSecret";
  label: string;
  readOnly: boolean;
  required: boolean;
  hasExisting: boolean;
  description: string;
  placeholder: string;
}) {
  if (readOnly) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <span className="text-foreground font-bold">{label}</span>
        <Badge
          color={hasExisting ? "success" : "filled"}
          size="sm"
          text={hasExisting ? "Configured" : "Not configured"}
        />
      </div>
    );
  }
  return (
    <div className="ph-no-capture">
      <Form.PasswordInputField
        control={form.control}
        name={name}
        label={label}
        required={required}
        description={description}
        autoComplete="new-password"
        placeholder={placeholder}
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
  disabled: boolean | { disabledReason: string };
  onChange: (value: string) => void;
}) {
  return (
    <FormField
      label={label}
      description={options.find((o) => o.value === value)?.description}
    >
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
