import type { UseFormReturn } from "react-hook-form";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Form } from "@/src/components/design-system/Form/Form";
import {
  GATEWAY_MCP_AUTH_HEADER_NAME_MAX_LENGTH,
  GATEWAY_MCP_AUTH_HEADER_PREFIX_MAX_LENGTH,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { McpServerSecretField } from "./McpServerSecretField";
import { McpServerTabSelectField } from "./McpServerTabSelectField";

const DEFAULT_CUSTOM_HEADER_NAME = "X-API-Key";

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

const HEADER_FORMAT_OPTIONS = [
  { value: "bearer", label: "Bearer token" },
  { value: "custom", label: "Custom header" },
] as const;

export function McpServerApiKeyAuthFields({
  form,
  authType,
  readOnly,
  isEditMode,
  requiresSharedApiKey,
  hasExistingSharedApiKey,
  onScopeChange,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  authType: "API_KEY_SHARED" | "API_KEY_USER";
  readOnly: boolean;
  isEditMode: boolean;
  requiresSharedApiKey: boolean;
  hasExistingSharedApiKey: boolean;
  onScopeChange: (next: GatewayMcpAuthType) => void;
}) {
  const headerName = form.watch("authHeaderName");
  const headerPrefix = form.watch("authHeaderPrefix");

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

  return (
    <>
      <McpServerTabSelectField
        label="Credentials"
        ariaLabel="API key credential scope"
        value={authType}
        options={API_KEY_SCOPE_OPTIONS}
        disabled={readOnly || isEditMode}
        onChange={(v) => onScopeChange(v as GatewayMcpAuthType)}
      />
      <McpServerTabSelectField
        label="Header format"
        ariaLabel="Header format"
        value={isBearerConfig ? "bearer" : "custom"}
        options={HEADER_FORMAT_OPTIONS}
        disabled={readOnly}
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
        <McpServerSecretField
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
  );
}
