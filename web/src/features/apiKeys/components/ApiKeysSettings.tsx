import { useState } from "react";

import { type FilterState } from "@langfuse/shared";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import Header from "@/src/components/layouts/header";
import { apiKeySearchRegistry } from "@/src/features/apiKeys/apiKeySearchRegistry";
import { ConnectedServiceAccountApiKeyTable } from "@/src/features/apiKeys/components/ServiceAccountApiKeyTable/ConnectedServiceAccountApiKeyTable";
import { CreateApiKeyButton } from "@/src/features/public-api/components/CreateApiKeyButton";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";

/** ApiKeysSettings is the organization settings page for API keys */
export function ApiKeysSettings({
  organization,
}: {
  organization: { id: string; name: string };
}) {
  const hasAccess = useHasOrganizationAccess({
    organizationId: organization.id,
    scope: "organization:CRUD_apiKeys",
  });
  const [filter, setFilter] = useState<FilterState>([]);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);

  if (!hasAccess) return <AccessDenied />;

  return (
    <div className="flex flex-col gap-6">
      <Header
        title="API keys"
        help={{
          description: "Learn more about API keys",
          href: "https://langfuse.com/docs/api#authentication",
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <TableSearchBar
            key={organization.id}
            tableName="api-keys"
            registry={apiKeySearchRegistry}
            filterState={filter}
            setFilterState={setFilter}
            observed={undefined}
            isV4={false}
            search={{ query: searchQuery, setQuery: setSearchQuery }}
          />
        </div>
        <CreateApiKeyButton entityId={organization.id} scope="organization" />
      </div>
      <section className="flex flex-col gap-2">
        <div className="flex flex-col gap-0.5">
          <h4 className="text-primary text-lg font-bold">
            Service account API keys
          </h4>
          <span className="text-muted-foreground text-xs">
            Use for services and integrations, scoped to the organization or a
            project.
          </span>
        </div>
        {/* Remount per organization so filters, sort and pages never carry over. */}
        <ConnectedServiceAccountApiKeyTable
          key={organization.id}
          orgId={organization.id}
          orgName={organization.name}
          filter={filter}
          searchQuery={searchQuery}
          hasWriteAccess={hasAccess}
        />
      </section>
    </div>
  );
}

/** AccessDenied tells a viewer without API key access that the page is closed to them */
function AccessDenied() {
  return (
    <div>
      <Header title="API keys" />
      <Banner title="Access denied">
        You do not have permission to view API keys for this organization.
      </Banner>
    </div>
  );
}
