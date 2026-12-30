import { useCallback, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";

import { secretKeyPrefix, type FilterState } from "@langfuse/shared";

import { type PastedText } from "@/src/components/design-system/fields/QueryInput/QueryInput";
import { apiKeySearchObserved } from "@/src/features/apiKeys/fns/apiKeySearchObserved";
import { apiKeySearchRegistry } from "@/src/features/apiKeys/fns/apiKeySearchRegistry";
import { CreateApiKeyButton } from "@/src/features/apiKeys/components/CreateApiKeyButton";
import { containsSecretKey } from "@/src/features/apiKeys/fns/containsSecretKey";
import { maskSecretKey } from "@/src/features/apiKeys/fns/maskSecretKey";
import { replacePastedSecretKeys } from "@/src/features/apiKeys/fns/replacePastedSecretKeys";
import { toServerFilters } from "@/src/features/apiKeys/fns/toServerFilters";
import { resolveKeyFilters } from "@/src/features/apiKeys/fns/resolveKeyFilters";
import { toServerSearchQuery } from "@/src/features/apiKeys/fns/toServerSearchQuery";
import { ConnectedServiceAccountApiKeyTable } from "@/src/features/apiKeys/components/ServiceAccountApiKeyTable/ConnectedServiceAccountApiKeyTable";
import { ConnectedUserApiKeyTable } from "@/src/features/apiKeys/components/UserApiKeyTable/ConnectedUserApiKeyTable";
import { TableSearchBar } from "@/src/features/search-bar/components/TableSearchBar";
import { withFieldOptions } from "@/src/features/search-bar/lib/fields";
import { api } from "@/src/utils/api";

const searchRegistry = apiKeySearchRegistry();
const searchObserved = apiKeySearchObserved();
const lookupNotice = "Looking up the API key for that secret key…";
const filterLookupNotice = "Looking up the API key for that key filter…";
const fieldSecretNotice =
  "Secret keys can only be searched on their own or with key:.";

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
  const registry = useProjectSearch(organization.projects);
  const { data: session } = useSession();
  const secretKeyPaste = useSecretKeyPaste(
    organization.id,
    setSearchQuery,
    setFilter,
  );
  const serverFilter = toServerFilters(filter, secretKeyPaste.publicKeys);
  const serverSearchQuery = toServerSearchQuery(
    searchQuery,
    secretKeyPaste.publicKeys,
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="w-full max-w-md min-w-0">
          <TableSearchBar
            key={secretKeyPaste.barKey}
            tableName="api-keys"
            registry={registry}
            filterState={filter}
            setFilterState={secretKeyPaste.setFilter}
            observed={searchObserved}
            isV4={false}
            inset
            searchIcon
            search={{ query: searchQuery, setQuery: secretKeyPaste.setQuery }}
            transformPaste={secretKeyPaste.transformPaste}
          />
          <SecretKeyPasteNotice notice={secretKeyPaste.notice} />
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
          filter={serverFilter}
          searchQuery={serverSearchQuery}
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
          filter={serverFilter}
          searchQuery={serverSearchQuery}
        />
      </section>
    </>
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

/** useProjectSearch lets the search bar take the organization's live projects by name */
function useProjectSearch(
  projects: { id: string; name: string; deletedAt?: Date | string | null }[],
): typeof searchRegistry {
  return useMemo(
    () =>
      withFieldOptions(
        searchRegistry,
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
