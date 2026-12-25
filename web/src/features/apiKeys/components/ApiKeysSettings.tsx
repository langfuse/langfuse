import { useMemo, useState } from "react";
import { useSession } from "next-auth/react";

import { type FilterState } from "@langfuse/shared";

import { apiKeySearchRegistry } from "@/src/features/apiKeys/apiKeySearchRegistry";
import { CreateApiKeyButton } from "@/src/features/apiKeys/components/CreateApiKeyButton";
import { ConnectedServiceAccountApiKeyTable } from "@/src/features/apiKeys/components/ServiceAccountApiKeyTable/ConnectedServiceAccountApiKeyTable";
import { ConnectedUserApiKeyTable } from "@/src/features/apiKeys/components/UserApiKeyTable/ConnectedUserApiKeyTable";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { withFieldOptions } from "@/src/features/search-bar/lib/fields";

/** ApiKeysSettings is the organization settings page for every user and service account API key the member may see */
export function ApiKeysSettings({
  organization,
}: {
  organization: {
    id: string;
    name: string;
    projects: { id: string; name: string; deletedAt?: Date | string | null }[];
  };
}) {
  return (
    <div className="flex flex-col gap-6">
      {/* Remount per organization so search, filters, sort and pages never carry over. */}
      <ApiKeysSettingsContent
        key={organization.id}
        organization={organization}
      />
    </div>
  );
}

/** ApiKeysSettingsContent holds the search and filter both tables share */
function ApiKeysSettingsContent({
  organization,
}: {
  organization: {
    id: string;
    name: string;
    projects: { id: string; name: string; deletedAt?: Date | string | null }[];
  };
}) {
  const [filter, setFilter] = useState<FilterState>([]);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const registry = useSearchRegistry(organization.projects);
  const { data: session } = useSession();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="w-full max-w-md min-w-0">
          <TableSearchBar
            tableName="api-keys"
            registry={registry}
            filterState={filter}
            setFilterState={setFilter}
            observed={undefined}
            isV4={false}
            inset
            searchIcon
            search={{ query: searchQuery, setQuery: setSearchQuery }}
          />
        </div>
        <CreateApiKeyButton
          orgId={organization.id}
          defaultResource={{ orgId: organization.id }}
        />
      </div>
      <section className="flex flex-col gap-2">
        <div className="flex flex-col gap-0.5">
          <h4 className="text-primary text-lg font-bold">User API keys</h4>
          <span className="text-muted-foreground text-xs">
            Use for personal scripts and tools. Acts with your permissions.
          </span>
        </div>
        <ConnectedUserApiKeyTable
          orgId={organization.id}
          userId={session?.user?.id}
          filter={filter}
          searchQuery={searchQuery}
        />
      </section>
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
        <ConnectedServiceAccountApiKeyTable
          orgId={organization.id}
          orgName={organization.name}
          filter={filter}
          searchQuery={searchQuery}
        />
      </section>
    </>
  );
}

/** useSearchRegistry lets the search bar take the organization's live projects by name */
function useSearchRegistry(
  projects: { id: string; name: string; deletedAt?: Date | string | null }[],
) {
  return useMemo(
    () =>
      withFieldOptions(
        apiKeySearchRegistry,
        "project",
        projects
          .filter((project) => !project.deletedAt)
          .map((project) => ({
            value: project.id,
            displayValue: project.name,
          })),
      ),
    [projects],
  );
}
