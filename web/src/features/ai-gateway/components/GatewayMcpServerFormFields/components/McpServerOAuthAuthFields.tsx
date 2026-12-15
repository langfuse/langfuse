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

export function McpServerOAuthAuthFields({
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
  const isAutomatic = form.watch("oauthRegistrationMode") === "automatic";

  const handleAutomaticToggle = (checked: boolean) => {
    form.setValue("oauthRegistrationMode", checked ? "automatic" : "static", {
      shouldDirty: true,
    });
    if (checked) form.setValue("oauthClientSecret", "", { shouldDirty: true });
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

      {!isAutomatic && oauthCallbackUrl ? (
        <Form.CopyInputField
          label="Callback URL"
          description="Register this redirect URI in your OAuth provider."
          value={oauthCallbackUrl}
          copyLabel="Copy callback URL"
          noCapture
        />
      ) : null}

      {!isAutomatic ? (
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
            required={false}
            hasExisting={hasExistingClientSecret}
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
