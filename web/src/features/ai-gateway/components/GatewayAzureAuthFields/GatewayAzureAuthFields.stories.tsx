import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { GatewayAzureAuthFields } from "./GatewayAzureAuthFields";

const meta = preview.meta({ component: GatewayAzureAuthFields });

const baseArgs = {
  onAuthMethodChange: fn(),
  isLangfuseCloud: false,
  isManagedIdentityDisabled: false,
  managedIdentityDisabledReason: null,
  tenantId: "",
  tenantIdError: null,
  onTenantIdChange: fn(),
  clientId: "",
  onClientIdChange: fn(),
  clientSecret: "",
  onClientSecretChange: fn(),
  hasSavedServicePrincipal: false,
  managedIdentityClientId: "",
  onManagedIdentityClientIdChange: fn(),
  children: <Input placeholder="Enter Azure API key" />,
};

export const ApiKeySelected = meta.story({
  args: {
    ...baseArgs,
    authMethod: "api_key",
  },
});

export const ServicePrincipalSelected = meta.story({
  args: {
    ...baseArgs,
    authMethod: "service_principal",
    tenantId: "00000000-0000-0000-0000-000000000001",
    clientId: "11111111-1111-1111-1111-111111111111",
    clientSecret: "example-secret",
  },
});

export const ServicePrincipalWithError = meta.story({
  args: {
    ...baseArgs,
    authMethod: "service_principal",
    tenantId: "../invalid",
    tenantIdError:
      "Tenant ID must be a directory (tenant) ID or a verified domain name.",
  },
});

export const ManagedIdentitySelected = meta.story({
  args: {
    ...baseArgs,
    authMethod: "managed_identity",
    managedIdentityClientId: "22222222-2222-2222-2222-222222222222",
  },
});

export const ManagedIdentityUnavailableOnDeployment = meta.story({
  args: {
    ...baseArgs,
    authMethod: "api_key",
    isManagedIdentityDisabled: true,
    managedIdentityDisabledReason:
      "Managed identity auth must be enabled on this deployment. Set LANGFUSE_AI_GATEWAY_AZURE_MANAGED_IDENTITY_ENABLED=true to enable it.",
  },
});

export const CloudDeployment = meta.story({
  args: {
    ...baseArgs,
    authMethod: "service_principal",
    isLangfuseCloud: true,
  },
});
