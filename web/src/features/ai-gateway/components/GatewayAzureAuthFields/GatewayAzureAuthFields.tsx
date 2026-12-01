import { type ChangeEvent, type ReactNode } from "react";
import { Lock } from "@langfuse/icons";

import { FormCompositeField } from "@/src/components/design-system/FormCompositeField/FormCompositeField";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/Input/Input";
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

  const handleTenantIdChange = (event: ChangeEvent<HTMLInputElement>) => {
    onTenantIdChange(event.target.value);
  };

  const handleClientIdChange = (event: ChangeEvent<HTMLInputElement>) => {
    onClientIdChange(event.target.value);
  };

  const handleClientSecretChange = (event: ChangeEvent<HTMLInputElement>) => {
    onClientSecretChange(event.target.value);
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
        <AzureServicePrincipalSection
          tenantId={tenantId}
          tenantIdError={tenantIdError}
          onTenantIdChange={handleTenantIdChange}
          clientId={clientId}
          onClientIdChange={handleClientIdChange}
          clientSecret={clientSecret}
          onClientSecretChange={handleClientSecretChange}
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

type AzureServicePrincipalSectionProps = {
  tenantId: string;
  tenantIdError?: string | null;
  onTenantIdChange: (event: ChangeEvent<HTMLInputElement>) => void;
  clientId: string;
  onClientIdChange: (event: ChangeEvent<HTMLInputElement>) => void;
  clientSecret: string;
  onClientSecretChange: (event: ChangeEvent<HTMLInputElement>) => void;
  hasSavedServicePrincipal: boolean;
  savedServicePrincipalClientId?: string;
};

function AzureServicePrincipalSection({
  tenantId,
  tenantIdError,
  onTenantIdChange,
  clientId,
  onClientIdChange,
  clientSecret,
  onClientSecretChange,
  hasSavedServicePrincipal,
  savedServicePrincipalClientId,
}: AzureServicePrincipalSectionProps) {
  const clientIdPlaceholder =
    hasSavedServicePrincipal && savedServicePrincipalClientId
      ? `${savedServicePrincipalClientId} (kept if empty)`
      : "Application (client) ID";
  const clientSecretPlaceholder = hasSavedServicePrincipal
    ? "Leave blank to keep current credentials"
    : "Enter client secret";

  return (
    <div className="ph-no-capture flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        Langfuse exchanges this Microsoft Entra ID app registration for
        short-lived bearer tokens. Grant the app the <code>Foundry User</code>{" "}
        or <code>Cognitive Services User</code> role on the Microsoft Foundry
        resource.
        {hasSavedServicePrincipal
          ? " Leave all fields empty to keep the current credentials."
          : null}
      </p>

      <FormField label="Tenant ID" error={tenantIdError ?? undefined}>
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            value={tenantId}
            onChange={onTenantIdChange}
            placeholder="Directory (tenant) ID"
            autoComplete="off"
            data-1p-ignore
            aria-describedby={inputDescribedById}
            aria-invalid={Boolean(tenantIdError)}
            error={Boolean(tenantIdError)}
          />
        )}
      </FormField>

      <FormField label="Client ID">
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            value={clientId}
            onChange={onClientIdChange}
            placeholder={clientIdPlaceholder}
            autoComplete="off"
            data-1p-ignore
            aria-describedby={inputDescribedById}
          />
        )}
      </FormField>

      <FormField label="Client secret">
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            type="password"
            value={clientSecret}
            onChange={onClientSecretChange}
            placeholder={clientSecretPlaceholder}
            autoComplete="new-password"
            data-1p-ignore
            aria-describedby={inputDescribedById}
          />
        )}
      </FormField>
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
