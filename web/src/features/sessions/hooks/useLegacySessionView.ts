import { TableViewPresetTableName } from "@langfuse/shared";
import { useRouter } from "next/router";
import { useMemo } from "react";
import { readPersistedSidebarFilterQuery } from "@/src/features/filters/lib/persistedSidebarFilterQuery";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { getLegacySessionFilterStorageKey } from "../fns/getLegacySessionFilterStorageKey";
import { parseLegacySessionListFilters } from "../fns/parseLegacySessionListFilters";
import { SESSION_DETAIL_SYSTEM_PRESETS } from "../session-detail-presets";

type SessionViewQuery = Partial<
  Record<
    | "filter"
    | "viewId"
    | "traceFilter"
    | "sessionView"
    | "tracesWithoutMatches"
    | "legacySessionFilter",
    string | null
  >
>;

function getLegacySource(
  query: SessionViewQuery,
  isSessionDetailPath: boolean,
  readStoredFilter: () => string,
) {
  if (query.traceFilter != null || query.sessionView != null) return {};
  if (query.legacySessionFilter != null)
    return { filter: query.legacySessionFilter };
  if (!isSessionDetailPath || query.tracesWithoutMatches != null) return {};
  if (query.filter != null) return { filter: query.filter };
  if (query.viewId != null) return { viewId: query.viewId };
  const stored = readStoredFilter();
  return stored ? { filter: stored, fromStorage: true } : {};
}

export function useLegacySessionView({
  projectId,
  enabled,
  status,
  query,
}: {
  projectId: string;
  enabled: boolean;
  status: "loading" | "authenticated" | "unauthenticated";
  query: SessionViewQuery;
}) {
  const router = useRouter();
  const isSessionDetailPath =
    /^\/project\/[^/]+\/sessions\/[^/?#]+\/?(?:[?#]|$)/.test(router.asPath);
  const source = getLegacySource(query, isSessionDetailPath, () =>
    readPersistedSidebarFilterQuery({
      storageKey: getLegacySessionFilterStorageKey(projectId),
      contextId: projectId,
    }),
  );
  const systemPreset = SESSION_DETAIL_SYSTEM_PRESETS.find(
    ({ id }) => id === source.viewId,
  );
  const canReadPresets = useHasProjectAccess({
    projectId,
    scope: "TableViewPresets:read",
  });
  const shouldFetch =
    enabled &&
    !!source.viewId &&
    !systemPreset &&
    status === "authenticated" &&
    canReadPresets;
  const preset = api.TableViewPresets.getById.useQuery(
    { projectId, viewId: source.viewId ?? "" },
    { enabled: shouldFetch, meta: { silentAllErrors: true } },
  );
  const isPending =
    enabled &&
    !!source.viewId &&
    !systemPreset &&
    (status === "loading" || (shouldFetch && preset.isLoading));
  const savedPreset = shouldFetch ? preset.data : undefined;
  const presetFilters =
    savedPreset?.tableName === TableViewPresetTableName.SessionDetail &&
    !savedPreset.searchQuery
      ? savedPreset.filters
      : undefined;
  const input = source.filter ?? systemPreset?.filters ?? presetFilters;
  const filters = useMemo(
    () => (input == null ? null : parseLegacySessionListFilters(input)),
    [input],
  );
  const errorCode = preset.error?.data?.code;
  const retry =
    shouldFetch &&
    preset.error &&
    errorCode !== "NOT_FOUND" &&
    errorCode !== "FORBIDDEN" &&
    errorCode !== "UNAUTHORIZED"
      ? () => preset.refetch()
      : undefined;

  return {
    filters,
    isPending,
    isUnsupported:
      !source.fromStorage &&
      !isPending &&
      filters === null &&
      (input != null || !!source.viewId),
    isSessionDetailPath,
    retry,
    source,
  };
}
