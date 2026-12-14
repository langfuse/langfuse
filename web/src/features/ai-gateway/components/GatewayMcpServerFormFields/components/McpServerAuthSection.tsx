import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { GATEWAY_MCP_AUTH_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";

const DEFAULT_CUSTOM_HEADER_NAME = "X-API-Key";
const AUTH_FIELD_NAMES = [
  "authHeaderName",
  "authHeaderPrefix",
  "authHeaderValue",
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
] as const;

const CREDENTIAL_SCOPE_OPTIONS = [
  {
    value: "API_KEY_SHARED",
    label: "Shared by organization",
    description:
      "An admin enters one API key that the gateway injects for all users.",
  },
  {
    value: "API_KEY_USER",
    label: "Per user",
    description:
      "Each user enters their own API key in Connect before calling this server.",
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
  hasExistingSharedApiKey,
  willClearUserCredentials,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  readOnly: boolean;
  requiresSharedApiKey: boolean;
  hasExistingSharedApiKey: boolean;
  willClearUserCredentials: boolean;
}) {
  const [open, setOpen] = useState(true);
  const authType = form.watch("authType");
  const headerName = form.watch("authHeaderName");
  const headerPrefix = form.watch("authHeaderPrefix");

  const isApiKey = authType !== "NONE";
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
    const nextAuthType: GatewayMcpAuthType =
      value === "API_KEY" ? "API_KEY_SHARED" : "NONE";
    form.setValue("authType", nextAuthType, { shouldDirty: true });
    if (nextAuthType !== "NONE" && !form.getValues("authHeaderName").trim()) {
      form.setValue("authHeaderName", GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME, {
        shouldDirty: true,
      });
      form.setValue(
        "authHeaderPrefix",
        GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
        { shouldDirty: true },
      );
    }
    if (nextAuthType === "NONE") {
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
          value={isApiKey ? "API_KEY" : "NONE"}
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

        {willClearUserCredentials ? (
          <Banner variant="warning">
            Changing authentication or the server URL origin removes all stored
            user API keys for this server.
          </Banner>
        ) : null}
      </div>
    </Stepper>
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
    <FormField
      control={form.control}
      name="authHeaderValue"
      label="API key"
      required={requiresSharedApiKey}
      description={
        canKeepExisting
          ? "Stored encrypted and never shown again. Enter a new value to rotate."
          : "Stored encrypted and injected by the gateway for all users."
      }
    >
      {({ id, inputDescribedById, error, value, onChange, onBlur }) => (
        <div className="ph-no-capture">
          <PasswordInput
            id={id}
            aria-describedby={inputDescribedById}
            aria-invalid={Boolean(error)}
            autoComplete="new-password"
            placeholder={
              canKeepExisting
                ? "Leave blank to keep existing API key"
                : "Enter API key"
            }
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
