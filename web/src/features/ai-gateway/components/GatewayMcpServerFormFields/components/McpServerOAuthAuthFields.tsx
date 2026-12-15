import type { UseFormReturn } from "react-hook-form";

import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import {
  GATEWAY_MCP_OAUTH_CLIENT_ID_MAX_LENGTH,
  GATEWAY_MCP_OAUTH_SCOPES_MAX_LENGTH,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type { GatewayMcpServerFormValues } from "@/src/features/ai-gateway/hooks/useGatewayMcpServerForm";
import { McpServerSecretField } from "./McpServerSecretField";
import { McpServerTabSelectField } from "./McpServerTabSelectField";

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

export function McpServerOAuthAuthFields({
  form,
  authType,
  readOnly,
  isEditMode,
  requiresClientSecret,
  hasExistingClientSecret,
  oauthCallbackUrl,
  onScopeChange,
}: {
  form: UseFormReturn<GatewayMcpServerFormValues>;
  authType: "OAUTH_USER" | "OAUTH_CLIENT_CREDENTIALS";
  readOnly: boolean;
  isEditMode: boolean;
  requiresClientSecret: boolean;
  hasExistingClientSecret: boolean;
  oauthCallbackUrl?: string;
  onScopeChange: (value: string) => void;
}) {
  const isShared = authType === "OAUTH_CLIENT_CREDENTIALS";
  const isAutomatic =
    !isShared && form.watch("oauthRegistrationMode") === "automatic";
  const showClientFields = isShared || !isAutomatic;
  const canKeepSecret =
    hasExistingClientSecret && (!isShared || !requiresClientSecret);

  const handleAutomaticToggle = (checked: boolean) => {
    form.setValue("oauthRegistrationMode", checked ? "automatic" : "static", {
      shouldDirty: true,
    });
    if (checked) form.setValue("oauthClientSecret", "", { shouldDirty: true });
    form.clearErrors(["oauthClientId", "oauthClientSecret"]);
  };

  return (
    <>
      <McpServerTabSelectField
        label="Credentials"
        ariaLabel="OAuth credential scope"
        value={authType}
        options={OAUTH_SCOPE_OPTIONS}
        disabled={readOnly || isEditMode}
        onChange={onScopeChange}
      />

      {!isShared ? (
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
      ) : null}

      {!isShared && !isAutomatic && oauthCallbackUrl ? (
        <Form.CopyInputField
          label="Callback URL"
          description="Register this redirect URI in your OAuth provider."
          value={oauthCallbackUrl}
          copyLabel="Copy callback URL"
          noCapture
        />
      ) : null}

      {showClientFields ? (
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
          <McpServerSecretField
            form={form}
            name="oauthClientSecret"
            label="Client secret"
            readOnly={readOnly}
            required={requiresClientSecret}
            hasExisting={hasExistingClientSecret}
            description={getOAuthSecretDescription(isShared, canKeepSecret)}
            placeholder={getOAuthSecretPlaceholder(isShared, canKeepSecret)}
          />
        </>
      ) : null}

      {isShared ? (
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
  );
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
