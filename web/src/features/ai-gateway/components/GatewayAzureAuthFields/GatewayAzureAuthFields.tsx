import { type ChangeEvent, type ReactNode } from "react";
import { Lock } from "@langfuse/icons";

import { AzureServicePrincipalFields } from "@/src/components/AzureServicePrincipalFields/AzureServicePrincipalFields";
import { FormCompositeField } from "@/src/components/design-system/FormCompositeField/FormCompositeField";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import type { GatewayAzureAuthMethod } from "@/src/features/ai-gateway/server/provider/azure";

export type { GatewayAzureAuthMethod };

export type GatewayAzureAuthFieldsProps = {
  authMethod: GatewayAzureAuthMethod;
  onAuthMethodChange: (method: GatewayAzureAuthMethod) => void;
  isLangfuseCloud: boolean;
  isManagedIdentityDisabled: boolean;
  managedIdentityDisabledReason: string | null;
  tenantId: string;
  tenantIdError?: string | null;
  onTenantIdChange: (tenantId: string) => void;
  clientId: string;
  onClientIdChange: (clientId: string) => void;
  clientSecret: string;
  onClientSecretChange: (clientSecret: string) => void;
  hasSavedServicePrincipal: boolean;
  savedServicePrincipalClientId?: string;
  managedIdentityClientId: string;
  onManagedIdentityClientIdChange: (clientId: string) => void;
  /** Rendered when `authMethod` is `"api_key"`. */
  children: ReactNode;
};

/** Authentication method selector and Microsoft Entra ID inputs for Azure AI Gateway connections. */
export function GatewayAzureAuthFields({
  authMethod,
  onAuthMethodChange,
  isLangfuseCloud,
  isManagedIdentityDisabled,
  managedIdentityDisabledReason,
  tenantId,
  tenantIdError,
  onTenantIdChange,
  clientId,
  onClientIdChange,
  clientSecret,
  onClientSecretChange,
  hasSavedServicePrincipal,
  savedServicePrincipalClientId,
  managedIdentityClientId,
  onManagedIdentityClientIdChange,
  children,
}: GatewayAzureAuthFieldsProps) {
  const handleMethodChange = (value: string) => {
    onAuthMethodChange(value as GatewayAzureAuthMethod);
  };

  const handleManagedIdentityClientIdChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    onManagedIdentityClientIdChange(event.target.value);
  };

  return (
    <div className="flex flex-col gap-4">
      <FormCompositeField
        label="Authentication method"
        description={
          !isLangfuseCloud && managedIdentityDisabledReason
            ? managedIdentityDisabledReason
            : undefined
        }
      >
        <Tabs value={authMethod} onValueChange={handleMethodChange}>
          <Tabs.List variant="inset" layout="full" gap="sm" size="md">
            <Tabs.Trigger value="api_key" label="API key" />
            <Tabs.Trigger value="service_principal" label="Service principal" />
            {!isLangfuseCloud ? (
              <Tabs.Trigger
                value="managed_identity"
                label="Managed identity"
                disabled={
                  managedIdentityDisabledReason
                    ? { disabledReason: managedIdentityDisabledReason }
                    : isManagedIdentityDisabled
                }
                icon={isManagedIdentityDisabled ? Lock : undefined}
              />
            ) : null}
          </Tabs.List>
        </Tabs>
      </FormCompositeField>

      {authMethod === "api_key" ? children : null}
      {authMethod === "service_principal" ? (
        <AzureServicePrincipalFields
          description={
            <>
              Langfuse exchanges this Microsoft Entra ID app registration for
              short-lived bearer tokens. Grant the app the{" "}
              <code>Foundry User</code> or <code>Cognitive Services User</code>{" "}
              role on the Microsoft Foundry resource.
              {hasSavedServicePrincipal
                ? " Leave all fields empty to keep the current credentials."
                : null}
            </>
          }
          tenantId={tenantId}
          tenantIdError={tenantIdError}
          onTenantIdChange={onTenantIdChange}
          clientId={clientId}
          onClientIdChange={onClientIdChange}
          clientSecret={clientSecret}
          onClientSecretChange={onClientSecretChange}
          hasSavedServicePrincipal={hasSavedServicePrincipal}
          savedServicePrincipalClientId={savedServicePrincipalClientId}
        />
      ) : null}
      {authMethod === "managed_identity" && !isLangfuseCloud ? (
        <AzureManagedIdentitySection
          managedIdentityClientId={managedIdentityClientId}
          onManagedIdentityClientIdChange={handleManagedIdentityClientIdChange}
        />
      ) : null}
    </div>
  );
}

type AzureManagedIdentitySectionProps = {
  managedIdentityClientId: string;
  onManagedIdentityClientIdChange: (
    event: ChangeEvent<HTMLInputElement>,
  ) => void;
};

function AzureManagedIdentitySection({
  managedIdentityClientId,
  onManagedIdentityClientIdChange,
}: AzureManagedIdentitySectionProps) {
  return (
    <div className="ph-no-capture flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        Langfuse requests Microsoft Entra ID tokens using the Azure managed
        identity or AKS workload identity attached to the web server. No secret
        is stored. Grant that identity the <code>Foundry User</code> or{" "}
        <code>Cognitive Services User</code> role on the Microsoft Foundry
        resource.
      </p>

      <FormField
        label="User-assigned client ID (optional)"
        description="Leave blank for a system-assigned managed identity or default AKS workload identity."
      >
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            value={managedIdentityClientId}
            onChange={onManagedIdentityClientIdChange}
            placeholder="Application (client) ID"
            autoComplete="off"
            data-1p-ignore
            aria-describedby={inputDescribedById}
          />
        )}
      </FormField>
    </div>
  );
}
