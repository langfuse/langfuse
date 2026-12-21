import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";

import { type FilterState } from "@langfuse/shared";

import Header from "@/src/components/layouts/header";
import { apiKeySearchRegistry } from "@/src/features/apiKeys/apiKeySearchRegistry";
import { CreateApiKeyButton } from "@/src/features/apiKeys/components/CreateApiKeyButton";
import { ConnectedServiceAccountApiKeyTable } from "@/src/features/apiKeys/components/ServiceAccountApiKeyTable/ConnectedServiceAccountApiKeyTable";
import { ConnectedUserApiKeyTable } from "@/src/features/apiKeys/components/UserApiKeyTable/ConnectedUserApiKeyTable";
import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { withFieldOptions } from "@/src/features/search-bar/lib/fields";

/** ApiKeysSettings is the organization settings page for every user and service account API key the member may see, optionally narrowed to a project */
export function ApiKeysSettings({
  organization,
}: {
  organization: {
    id: string;
    name: string;
    projects: { id: string; name: string; deletedAt?: Date | string | null }[];
  };
}) {
  const projectId = useProjectIdParam();

  return (
    <div className="flex flex-col gap-6">
      <Header
        title="API keys"
        help={{
          description: "Learn more about API keys",
          href: "https://langfuse.com/docs/api#authentication",
        }}
      />
      {/* Remount per organization and project link so search, filters, sort and pages never carry over. */}
      <ApiKeysSettingsContent
        key={`${organization.id}:${projectId ?? ""}`}
        organization={organization}
        projectId={projectId}
      />
    </div>
  );
}

/** ApiKeysSettingsContent holds the search and filter both tables share, starting narrowed to projectId */
function ApiKeysSettingsContent({
  organization,
  projectId,
}: {
  organization: {
    id: string;
    name: string;
    projects: { id: string; name: string; deletedAt?: Date | string | null }[];
  };
  projectId: string | undefined;
}) {
  const [filter, setFilter] = useState<FilterState>(() =>
    projectFilter(projectId),
  );
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const registry = useSearchRegistry(organization.projects);
  const { data: session } = useSession();

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <TableSearchBar
            tableName="api-keys"
            registry={registry}
            filterState={filter}
            setFilterState={setFilter}
            observed={undefined}
            isV4={false}
            search={{ query: searchQuery, setQuery: setSearchQuery }}
          />
        </div>
        <CreateApiKeyButton
          orgId={organization.id}
          defaultResource={defaultResource(organization.id, projectId)}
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

/** useProjectIdParam is the project an organizationApiKeysHref link narrowed the page to, if any */
function useProjectIdParam(): string | undefined {
  const { projectId } = useRouter().query;
  if (typeof projectId !== "string" || projectId === "") return undefined;
  return projectId;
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

/** projectFilter narrows the list to one project, or not at all */
function projectFilter(projectId: string | undefined): FilterState {
  if (!projectId) return [];
  return [
    {
      column: "project",
      type: "stringOptions",
      operator: "any of",
      value: [projectId],
    },
  ];
}

/** defaultResource preselects the linked project in the create dialog, else the organization */
function defaultResource(
  orgId: string,
  projectId: string | undefined,
): ApiKeyResource {
  if (projectId) return { projectId };
  return { orgId };
}
