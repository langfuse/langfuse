import { useState } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import Header from "@/src/components/layouts/header";
import { ConnectedServiceAccountApiKeyTable } from "@/src/features/apiKeys/components/ServiceAccountApiKeyTable/ConnectedServiceAccountApiKeyTable";
import { CreateApiKeyButton } from "@/src/features/public-api/components/CreateApiKeyButton";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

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
  const search = useSearch();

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
        <div className="w-full max-w-xs min-w-0">
          <SearchInput
            value={search.draft}
            placeholder="Search by name"
            onChange={search.onChange}
            onSubmit={search.onSubmit}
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
          searchQuery={search.query}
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

/** useSearch commits the search on submit, and at once when it is cleared */
function useSearch() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");

  return {
    draft,
    query,
    onChange: (value: string) => {
      setDraft(value);
      if (value === "") setQuery("");
    },
    onSubmit: (value: string) => {
      setDraft(value);
      setQuery(value);
    },
  };
}
