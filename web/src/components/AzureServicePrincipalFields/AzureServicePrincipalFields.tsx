import { type ChangeEvent, type ReactNode } from "react";

import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";

export type AzureServicePrincipalFieldsProps = {
  /** Explains the token exchange and the role the app registration needs. */
  description: ReactNode;
  tenantId: string;
  tenantIdError?: string | null;
  onTenantIdChange: (tenantId: string) => void;
  clientId: string;
  clientIdError?: string | null;
  onClientIdChange: (clientId: string) => void;
  clientSecret: string;
  clientSecretError?: string | null;
  onClientSecretChange: (clientSecret: string) => void;
  hasSavedServicePrincipal: boolean;
  savedServicePrincipalClientId?: string;
};

/** Tenant ID, client ID and client secret inputs for a Microsoft Entra ID service principal. */
export function AzureServicePrincipalFields({
  description,
  tenantId,
  tenantIdError,
  onTenantIdChange,
  clientId,
  clientIdError,
  onClientIdChange,
  clientSecret,
  clientSecretError,
  onClientSecretChange,
  hasSavedServicePrincipal,
  savedServicePrincipalClientId,
}: AzureServicePrincipalFieldsProps) {
  const clientIdPlaceholder =
    hasSavedServicePrincipal && savedServicePrincipalClientId
      ? savedServicePrincipalClientId
      : "Application (client) ID";
  const clientSecretPlaceholder = hasSavedServicePrincipal
    ? "Leave blank to keep current credentials"
    : "Enter client secret";

  const handleTenantIdChange = (event: ChangeEvent<HTMLInputElement>) => {
    onTenantIdChange(event.target.value);
  };

  const handleClientIdChange = (event: ChangeEvent<HTMLInputElement>) => {
    onClientIdChange(event.target.value);
  };

  const handleClientSecretChange = (event: ChangeEvent<HTMLInputElement>) => {
    onClientSecretChange(event.target.value);
  };

  return (
    <div className="ph-no-capture flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">{description}</p>

      <FormField label="Tenant ID" error={tenantIdError ?? undefined}>
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            value={tenantId}
            onChange={handleTenantIdChange}
            placeholder="Directory (tenant) ID"
            autoComplete="off"
            data-1p-ignore
            aria-describedby={inputDescribedById}
            aria-invalid={Boolean(tenantIdError)}
            error={Boolean(tenantIdError)}
          />
        )}
      </FormField>

      <FormField label="Client ID" error={clientIdError ?? undefined}>
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            value={clientId}
            onChange={handleClientIdChange}
            placeholder={clientIdPlaceholder}
            autoComplete="off"
            data-1p-ignore
            aria-describedby={inputDescribedById}
            aria-invalid={Boolean(clientIdError)}
            error={Boolean(clientIdError)}
          />
        )}
      </FormField>

      <FormField label="Client secret" error={clientSecretError ?? undefined}>
        {({ id, inputDescribedById }) => (
          <Input
            id={id}
            type="password"
            value={clientSecret}
            onChange={handleClientSecretChange}
            placeholder={clientSecretPlaceholder}
            autoComplete="new-password"
            data-1p-ignore
            aria-describedby={inputDescribedById}
            aria-invalid={Boolean(clientSecretError)}
            error={Boolean(clientSecretError)}
          />
        )}
      </FormField>
    </div>
  );
}
