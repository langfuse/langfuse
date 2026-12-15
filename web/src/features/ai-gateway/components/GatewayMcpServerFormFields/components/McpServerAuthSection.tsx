import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { GATEWAY_MCP_AUTH_LABELS } from "@/src/features/ai-gateway/constants/gatewayMcpPresentation";
import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import type { GatewayMcpAuthType } from "@/src/features/ai-gateway/types/gatewayMcpServer";
import { McpServerApiKeyAuthFields } from "./McpServerApiKeyAuthFields";
import { McpServerOAuthAuthFields } from "./McpServerOAuthAuthFields";
import { McpServerTabSelectField } from "./McpServerTabSelectField";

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

  const isApiKey = authType === "API_KEY_SHARED" || authType === "API_KEY_USER";
  const isOAuth =
    authType === "OAUTH_USER" || authType === "OAUTH_CLIENT_CREDENTIALS";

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

  const handleMethodChange = (value: string) => {
    if (value === "API_KEY") setAuthType("API_KEY_USER");
    else if (value === "OAUTH") setAuthType("OAUTH_USER");
    else setAuthType("NONE");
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
            title={GATEWAY_MCP_AUTH_LABELS[authType]}
          >
            {GATEWAY_MCP_AUTH_LABELS[authType]}
          </span>
        )
      }
    >
      <div className="flex flex-col gap-4 pt-2">
        <McpServerTabSelectField
          label="Method"
          ariaLabel="Authentication method"
          value={resolveMethodValue(isOAuth, isApiKey)}
          options={METHOD_OPTIONS}
          disabled={readOnly || isEditMode}
          onChange={handleMethodChange}
        />

        {isApiKey ? (
          <McpServerApiKeyAuthFields
            form={form}
            authType={authType}
            readOnly={readOnly}
            isEditMode={isEditMode}
            requiresSharedApiKey={requiresSharedApiKey}
            hasExistingSharedApiKey={hasExistingSharedApiKey}
            onScopeChange={setAuthType}
          />
        ) : null}

        {isOAuth ? (
          <McpServerOAuthAuthFields
            form={form}
            authType={authType}
            readOnly={readOnly}
            isEditMode={isEditMode}
            requiresClientSecret={requiresOAuthClientSecret}
            hasExistingClientSecret={hasExistingOAuthClientSecret}
            oauthCallbackUrl={oauthCallbackUrl}
            onScopeChange={(v) => setAuthType(v as GatewayMcpAuthType)}
          />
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

function resolveMethodValue(isOAuth: boolean, isApiKey: boolean): string {
  if (isOAuth) return "OAUTH";
  if (isApiKey) return "API_KEY";
  return "NONE";
}
