import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Switch } from "@/src/components/design-system/Switch/Switch";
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
  requiresSharedApiKey,
  requiresOAuthClientSecret,
  hasExistingSharedApiKey,
  hasExistingOAuthClientSecret,
  oauthCallbackUrl,
  willClearUserCredentials,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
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

  const isApiKey = authType === "API_KEY_SHARED" || authType === "API_KEY_USER";
  const isOAuth =
    authType === "OAUTH_USER" || authType === "OAUTH_CLIENT_CREDENTIALS";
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
  const canKeepExistingApiKey =
    hasExistingSharedApiKey && !requiresSharedApiKey;

  const handleMethodChange = (value: string) => {
    let nextAuthType: GatewayMcpAuthType = "NONE";
    if (value === "API_KEY") nextAuthType = "API_KEY_USER";
    else if (value === "OAUTH") nextAuthType = "OAUTH_USER";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    if (
      nextAuthType === "API_KEY_USER" &&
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
    form.setValue("authHeaderValue", "", { shouldDirty: true });
    form.clearErrors([...AUTH_FIELD_NAMES]);
  };

  const handleApiKeyScopeChange = (value: string) => {
    const nextAuthType: GatewayMcpAuthType =
      value === "API_KEY_USER" ? "API_KEY_USER" : "API_KEY_SHARED";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    if (nextAuthType === "API_KEY_USER") {
      form.setValue("authHeaderValue", "", { shouldDirty: true });
    }
    form.clearErrors([...AUTH_FIELD_NAMES]);
  };

  const handleOAuthScopeChange = (value: string) => {
    const nextAuthType: GatewayMcpAuthType =
      value === "OAUTH_CLIENT_CREDENTIALS"
        ? "OAUTH_CLIENT_CREDENTIALS"
        : "OAUTH_USER";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    if (nextAuthType === "OAUTH_CLIENT_CREDENTIALS") {
      form.setValue("oauthRegistrationMode", "static", { shouldDirty: true });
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
              ariaLabel="API key credential scope"
              value={authType}
              options={API_KEY_SCOPE_OPTIONS}
              disabled={readOnly}
              onChange={handleApiKeyScopeChange}
            />

            <TabSelectField
              label="Header format"
              ariaLabel="Header format"
              value={headerFormat}
              options={HEADER_FORMAT_OPTIONS}
              disabled={readOnly}
              onChange={handleHeaderFormatChange}
            />

            {headerFormat === "custom" ? (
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
              <SharedApiKeyField
                form={form}
                readOnly={readOnly}
                requiresSharedApiKey={requiresSharedApiKey}
                canKeepExisting={canKeepExistingApiKey}
                hasExistingSharedApiKey={hasExistingSharedApiKey}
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
              disabled={readOnly}
              onChange={handleOAuthScopeChange}
            />

            {authType === "OAUTH_CLIENT_CREDENTIALS" ? (
              <SharedOAuthFields
                form={form}
                readOnly={readOnly}
                requiresClientSecret={requiresOAuthClientSecret}
                hasExistingClientSecret={hasExistingOAuthClientSecret}
              />
            ) : (
              <PerUserOAuthFields
                form={form}
                readOnly={readOnly}
                hasExistingClientSecret={hasExistingOAuthClientSecret}
                oauthCallbackUrl={oauthCallbackUrl}
              />
            )}
          </>
        ) : null}

        {willClearUserCredentials ? (
          <Banner variant="warning">
            Changing authentication, the OAuth client, or the server URL origin
            removes all stored user credentials for this server.
          </Banner>
        ) : null}
      </div>
    </Stepper>
  );
}

function SharedOAuthFields({
  form,
  readOnly,
  requiresClientSecret,
  hasExistingClientSecret,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  requiresClientSecret: boolean;
  hasExistingClientSecret: boolean;
}) {
  const canKeepExistingSecret =
    hasExistingClientSecret && !requiresClientSecret;

  return (
    <>
      <Form.InputField
        control={form.control}
        name="oauthTokenUrl"
        label="Token URL"
        description="Auto-discovered. Override only if discovery fails."
        placeholder="Discovered from server metadata"
        disabled={readOnly}
        noCapture
      />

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

      <OAuthClientSecretField
        form={form}
        readOnly={readOnly}
        required={requiresClientSecret}
        hasExistingClientSecret={hasExistingClientSecret}
        description={
          canKeepExistingSecret
            ? "Stored encrypted. Leave blank to keep existing secret."
            : "Stored encrypted and used to request machine-to-machine tokens."
        }
        placeholder={
          canKeepExistingSecret
            ? "Leave blank to keep existing secret"
            : "Enter OAuth client secret"
        }
      />

      <OAuthScopesField form={form} readOnly={readOnly} />
    </>
  );
}

function PerUserOAuthFields({
  form,
  readOnly,
  hasExistingClientSecret,
  oauthCallbackUrl,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  hasExistingClientSecret: boolean;
  oauthCallbackUrl?: string;
}) {
  const registrationMode = form.watch("oauthRegistrationMode");
  const isAutomatic = registrationMode === "automatic";

  const handleAutomaticToggle = (checked: boolean) => {
    const nextMode: GatewayMcpOAuthRegistrationMode = checked
      ? "automatic"
      : "static";
    form.setValue("oauthRegistrationMode", nextMode, { shouldDirty: true });
    if (nextMode === "automatic") {
      form.setValue("oauthClientSecret", "", { shouldDirty: true });
    }
    form.clearErrors(["oauthClientId", "oauthClientSecret"]);
  };

  return (
    <>
      <FormField
        label="Client"
        description="Registers Langfuse as a client via metadata document or dynamic client registration, so there's nothing to set up in the provider. Turn off to use a client you registered yourself."
      >
        {({ id, inputDescribedById }) => (
          <div className="flex items-center gap-2.5 pt-0.5">
            <Switch
              id={id}
              aria-describedby={inputDescribedById}
              checked={isAutomatic}
              disabled={readOnly}
              onCheckedChange={handleAutomaticToggle}
            />
            <label htmlFor={id} className="text-foreground text-sm">
              Discover automatically
            </label>
          </div>
        )}
      </FormField>

      {!isAutomatic ? (
        <>
          {oauthCallbackUrl ? (
            <Form.CopyInputField
              label="Callback URL"
              description="Register this redirect URI in your OAuth provider."
              value={oauthCallbackUrl}
              copyLabel="Copy callback URL"
              noCapture
            />
          ) : null}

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

          <OAuthClientSecretField
            form={form}
            readOnly={readOnly}
            required={false}
            hasExistingClientSecret={hasExistingClientSecret}
            description={
              hasExistingClientSecret
                ? "Stored encrypted. Leave blank to keep existing secret."
                : "Optional for public PKCE clients."
            }
            placeholder={
              hasExistingClientSecret
                ? "Leave blank to keep existing secret"
                : "Optional"
            }
          />
        </>
      ) : null}

      <OAuthScopesField form={form} readOnly={readOnly} />
    </>
  );
}

function OAuthClientSecretField({
  form,
  readOnly,
  required,
  hasExistingClientSecret,
  description,
  placeholder,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  required: boolean;
  hasExistingClientSecret: boolean;
  description: string;
  placeholder: string;
}) {
  if (readOnly) {
    return (
      <div className="flex items-center gap-2 text-xs">
        <span className="text-foreground font-bold">Client secret</span>
        <Badge
          color={hasExistingClientSecret ? "success" : "filled"}
          size="sm"
          text={hasExistingClientSecret ? "Configured" : "Not configured"}
        />
      </div>
    );
  }

  return (
    <div className="ph-no-capture">
      <Form.PasswordInputField
        control={form.control}
        name="oauthClientSecret"
        label="Client secret"
        required={required}
        description={description}
        autoComplete="new-password"
        placeholder={placeholder}
      />
    </div>
  );
}

function OAuthScopesField({
  form,
  readOnly,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
}) {
  return (
    <Form.InputField
      control={form.control}
      name="oauthScopes"
      label="Scopes (optional)"
      placeholder="Leave empty to use server defaults"
      maxLength={GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH}
      disabled={readOnly}
      noCapture
    />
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
  if (authType === "OAUTH_USER" || authType === "OAUTH_CLIENT_CREDENTIALS") {
    return "OAUTH";
  }
  if (authType === "API_KEY_SHARED" || authType === "API_KEY_USER") {
    return "API_KEY";
  }
  return "NONE";
}
