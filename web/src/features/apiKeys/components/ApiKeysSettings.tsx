import { useCallback, useRef, useState } from "react";

import { secretKeyPrefix, type FilterState } from "@langfuse/shared";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { type PastedText } from "@/src/components/design-system/fields/QueryInput/QueryInput";
import Header from "@/src/components/layouts/header";
import { apiKeySearchObserved } from "@/src/features/apiKeys/fns/apiKeySearchObserved";
import { apiKeySearchRegistry } from "@/src/features/apiKeys/fns/apiKeySearchRegistry";
import { containsSecretKey } from "@/src/features/apiKeys/fns/containsSecretKey";
import { maskSecretKey } from "@/src/features/apiKeys/fns/maskSecretKey";
import { replacePastedSecretKeys } from "@/src/features/apiKeys/fns/replacePastedSecretKeys";
import { toServerFilters } from "@/src/features/apiKeys/fns/toServerFilters";
import { resolveKeyFilters } from "@/src/features/apiKeys/fns/resolveKeyFilters";
import { toServerSearchQuery } from "@/src/features/apiKeys/fns/toServerSearchQuery";
import { ConnectedServiceAccountApiKeyTable } from "@/src/features/apiKeys/components/ServiceAccountApiKeyTable/ConnectedServiceAccountApiKeyTable";
import { CreateApiKeyButton } from "@/src/features/public-api/components/CreateApiKeyButton";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { api } from "@/src/utils/api";

const searchRegistry = apiKeySearchRegistry();
const searchObserved = apiKeySearchObserved();
const lookupNotice = "Looking up the API key for that secret key…";
const filterLookupNotice = "Looking up the API key for that key filter…";
const fieldSecretNotice =
  "Secret keys can only be searched on their own or with key:.";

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

  if (!hasAccess) return <AccessDenied />;

  // Remount per organization so search, filters, sort and pages never carry over.
  return (
    <OrganizationApiKeys
      key={organization.id}
      organization={organization}
      hasWriteAccess={hasAccess}
    />
  );
}

/** OrganizationApiKeys holds one organization's search and lists its API keys */
function OrganizationApiKeys({
  organization,
  hasWriteAccess,
}: {
  organization: { id: string; name: string };
  hasWriteAccess: boolean;
}) {
  const [filter, setFilter] = useState<FilterState>([]);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const secretKeyPaste = useSecretKeyPaste(
    organization.id,
    setSearchQuery,
    setFilter,
  );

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
            key={secretKeyPaste.barKey}
            tableName="api-keys"
            registry={searchRegistry}
            filterState={filter}
            setFilterState={secretKeyPaste.setFilter}
            observed={searchObserved}
            isV4={false}
            search={{ query: searchQuery, setQuery: secretKeyPaste.setQuery }}
            transformPaste={secretKeyPaste.transformPaste}
          />
          <SecretKeyPasteNotice notice={secretKeyPaste.notice} />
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
        <ConnectedServiceAccountApiKeyTable
          orgId={organization.id}
          orgName={organization.name}
          filter={toServerFilters(filter, secretKeyPaste.publicKeys)}
          searchQuery={toServerSearchQuery(
            searchQuery,
            secretKeyPaste.publicKeys,
          )}
          hasWriteAccess={hasWriteAccess}
        />
      </section>
    </div>
  );
}

/** SecretKeyPasteNotice says why a pasted secret key left the search */
function SecretKeyPasteNotice({ notice }: { notice: string | null }) {
  if (!notice) return <span role="status" aria-live="polite" />;
  return (
    <span
      role="status"
      aria-live="polite"
      className="text-muted-foreground mt-1 block text-xs"
    >
      {notice}
    </span>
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

/** useSecretKeyPaste turns a pasted or typed secret key into an exact key filter on its masked form, which the list receives as the public key, so the secret never enters the search */
function useSecretKeyPaste(
  orgId: string,
  setSearchQuery: (query: string | null) => void,
  setFilterState: (filters: FilterState) => void,
) {
  const { mutateAsync: findBySecret } = api.apiKeys.findBySecret.useMutation({
    meta: { silentAllErrors: true },
  });
  const [notice, setNotice] = useState<string | null>(null);
  const latestPaste = useRef(0);
  const latestFilterLookup = useRef(0);
  const [barKey, setBarKey] = useState(0);
  const appliedQuery = useRef<string | null>(null);
  const appliedFilters = useRef<FilterState>([]);

  const [publicKeys, setPublicKeys] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );

  // The bar shows the masked secret; the server gets the public key it maps to.
  const findMaskedKey = useCallback(
    async (secretKey: string) => {
      const match = await findBySecret({ orgId, secretKey });
      if (!match) return null;
      const masked = maskSecretKey(secretKey);
      setPublicKeys((current) => new Map(current).set(masked, match.publicKey));
      return masked;
    },
    [findBySecret, orgId],
  );

  const transformPaste = useCallback(
    (text: string): string | Promise<PastedText> => {
      const pasteId = ++latestPaste.current;
      setNotice(null);
      if (!containsSecretKey(text)) return text;
      return replacePastedSecretKeys(text, async (secretKey) => {
        const masked = await findMaskedKey(secretKey);
        if (masked === null) return null;
        return keyFilterText(masked);
      }).then((result) => ({
        text: result.text,
        onInserted: () => {
          if (pasteId === latestPaste.current) {
            setNotice(pasteNotice(result.unmatched));
          }
        },
      }));
    },
    [findMaskedKey],
  );

  const setQuery = useCallback(
    (query: string | null) => {
      // A blur re-commits the applied query; that must not cancel a lookup.
      if (query === appliedQuery.current) return;
      const pasteId = ++latestPaste.current;
      if (query === null || !containsSecretKey(query)) {
        appliedQuery.current = query;
        setSearchQuery(query);
        setNotice(withoutLookupNotice);
        return;
      }
      // Remount the bar from the last applied query, so the typed secret leaves it at once.
      setBarKey((key) => key + 1);
      setNotice(lookupNotice);
      const maskedKeys: string[] = [];
      replacePastedSecretKeys(query, async (secretKey) => {
        const masked = await findMaskedKey(secretKey);
        if (masked !== null) maskedKeys.push(masked);
        return masked;
      })
        .then((result) => {
          if (pasteId !== latestPaste.current) return;
          // A typed secret becomes an exact key filter, like a pasted one.
          const text = maskedKeys.reduce(
            (remaining, masked) => remaining.replace(masked, ""),
            result.text,
          );
          appliedQuery.current = nullIfBlank(text.replace(/ {2,}/g, " "));
          setSearchQuery(appliedQuery.current);
          appliedFilters.current = [
            ...appliedFilters.current,
            ...maskedKeys.map(keyFilter),
          ];
          setFilterState(appliedFilters.current);
          setNotice(
            (current) =>
              pasteNotice(result.unmatched) ?? withoutLookupNotice(current),
          );
        })
        .catch(() => undefined);
    },
    [findMaskedKey, setFilterState, setSearchQuery],
  );

  // A key filter's secret is looked up and shown masked; any other filter holding a secret is dropped.
  const setFilter = useCallback(
    (filters: FilterState) => {
      const lookupId = ++latestFilterLookup.current;
      const kept = filters.filter(
        (filter) => !filterHoldsUnresolvedSecret(filter, publicKeys),
      );
      const keyFilters = filters.filter(
        (filter) =>
          filter.column === "key" &&
          filterHoldsUnresolvedSecret(filter, publicKeys),
      );
      if (kept.length !== filters.length) {
        ++latestPaste.current;
        setBarKey((key) => key + 1);
      }
      setNotice(
        filterNotice(
          filters.length - kept.length - keyFilters.length,
          keyFilters.length,
        ),
      );
      appliedFilters.current = kept;
      setFilterState(kept);
      if (keyFilters.length === 0) return;
      resolveKeyFilters(keyFilters, publicKeys, findMaskedKey)
        .then((result) => {
          if (lookupId !== latestFilterLookup.current) return;
          appliedFilters.current = [
            ...appliedFilters.current,
            ...result.filters,
          ];
          setFilterState(appliedFilters.current);
          setBarKey((key) => key + 1);
          setNotice(
            (current) =>
              pasteNotice(result.unmatched) ?? withoutFilterNotices(current),
          );
        })
        .catch(() => undefined);
    },
    [findMaskedKey, publicKeys, setFilterState],
  );

  return { transformPaste, setQuery, setFilter, notice, barKey, publicKeys };
}

/** filterHoldsUnresolvedSecret reports whether a filter holds secret key text other than a resolved masked key */
function filterHoldsUnresolvedSecret(
  filter: FilterState[number],
  publicKeys: ReadonlyMap<string, string>,
): boolean {
  return filterValueTexts(filter).some((text) => {
    if (filter.column === "key" && publicKeys.has(text)) return false;
    return text.includes(secretKeyPrefix);
  });
}

/** filterValueTexts lists a filter's value as text, one entry per option */
function filterValueTexts(filter: FilterState[number]): string[] {
  if (typeof filter.value === "string") return [filter.value];
  if (Array.isArray(filter.value)) {
    return filter.value.map((option: unknown) => {
      if (typeof option === "string") return option;
      return JSON.stringify(option);
    });
  }
  return [JSON.stringify(filter.value ?? "")];
}

/** keyFilterText is the search text of an exact key filter */
function keyFilterText(key: string): string {
  return `key:=${key}`;
}

/** keyFilter is an exact key filter */
function keyFilter(key: string): FilterState[number] {
  return { type: "string", column: "key", operator: "=", value: key };
}

/** withoutLookupNotice drops the looking-up notice and keeps any other */
function withoutLookupNotice(notice: string | null): string | null {
  if (notice === lookupNotice) return null;
  return notice;
}

/** filterNotice is the notice a filter commit sets: dropped secrets first, then a pending lookup, else it clears filter notices */
function filterNotice(
  dropped: number,
  lookups: number,
): string | null | ((notice: string | null) => string | null) {
  if (dropped > 0) return fieldSecretNotice;
  if (lookups > 0) return filterLookupNotice;
  return withoutFilterNotices;
}

/** withoutFilterNotices drops the field-secret and key-filter lookup notices and keeps any other */
function withoutFilterNotices(notice: string | null): string | null {
  if (notice === fieldSecretNotice || notice === filterLookupNotice)
    return null;
  return notice;
}

/** nullIfBlank turns an empty search into no search */
function nullIfBlank(query: string): string | null {
  if (query.trim() === "") return null;
  return query;
}

/** pasteNotice tells the viewer that a pasted secret key matched no key they can see */
function pasteNotice(unmatched: number): string | null {
  if (unmatched === 0) return null;
  return "No API key matches that secret key, so it was removed from the search.";
}
