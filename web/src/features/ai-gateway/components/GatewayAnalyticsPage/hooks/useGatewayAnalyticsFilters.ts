import { useMemo } from "react";
import { ArrayParam, useQueryParams, withDefault } from "use-query-params";
import type { FilterState } from "@langfuse/shared";

import type { GatewayAnalyticsLabelSource } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/types/gatewayAnalyticsWidget";
import { GATEWAY_GROUP_SPEND_DIMENSION } from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";

const EMPTY_GROUP_LABELS: ReadonlyMap<string, string> = new Map();
const EMPTY_IDS: string[] = [];

/**
 * Group, user, and API key selections, kept in the URL so the filters in the
 * page title row and the dashboard below share them. Values are IDs; options
 * show group, member, and API key names. Viewers without the User or Group
 * filter ignore shared `users` / `groups` params, since they would have no
 * control to clear them.
 */
export function useGatewayAnalyticsFilters({
  labels,
  groupLabels = EMPTY_GROUP_LABELS,
  apiKeyOwnerById,
  canFilterByUser,
  hasGroupsEntitlement = false,
  hasGroups,
}: {
  labels: Record<GatewayAnalyticsLabelSource, ReadonlyMap<string, string>>;
  groupLabels?: ReadonlyMap<string, string>;
  apiKeyOwnerById: ReadonlyMap<string, string | null>;
  canFilterByUser: boolean;
  hasGroupsEntitlement?: boolean;
  /** `undefined` while labels are loading or failed to load; boolean once known. */
  hasGroups?: boolean;
}) {
  const [query, setQuery] = useQueryParams({
    groups: withDefault(ArrayParam, []),
    users: withDefault(ArrayParam, []),
    gatewayKeys: withDefault(ArrayParam, []),
  });
  const rawGroupIds = useMemo(() => withoutNulls(query.groups), [query.groups]);
  // Honor a shared `?groups=` param while labels are loading or if loading
  // fails, and keep the control visible so the user can still clear it; once
  // labels confirm the org has no groups (`hasGroups === false`), ignore it.
  const canFilterByGroup =
    canFilterByUser && hasGroupsEntitlement && hasGroups !== false;
  const showGroupFilter =
    canFilterByGroup && (hasGroups === true || rawGroupIds.length > 0);
  const groupIds = canFilterByGroup ? rawGroupIds : EMPTY_IDS;
  const userIds = useMemo(
    () => (canFilterByUser ? withoutNulls(query.users) : []),
    [canFilterByUser, query.users],
  );
  const rawApiKeyIds = useMemo(
    () => withoutNulls(query.gatewayKeys),
    [query.gatewayKeys],
  );
  const apiKeyIds = useMemo(
    () => filterMatchingGatewayKeys(rawApiKeyIds, userIds, apiKeyOwnerById),
    [rawApiKeyIds, userIds, apiKeyOwnerById],
  );

  const filters = useMemo(
    () => [
      ...anyOfArray(GATEWAY_GROUP_SPEND_DIMENSION, groupIds),
      ...anyOf("aiGatewayKeyOwnerUserId", userIds),
      ...anyOf("aiGatewayKeyId", apiKeyIds),
    ],
    [groupIds, userIds, apiKeyIds],
  );

  const groupOptions = useMemo(() => toOptions(groupLabels), [groupLabels]);
  const userOptions = useMemo(() => toOptions(labels.users), [labels.users]);
  const apiKeyOptions = useMemo(
    () => toApiKeyOptions(labels.apiKeys, userIds, apiKeyOwnerById),
    [labels.apiKeys, userIds, apiKeyOwnerById],
  );

  return {
    filters,
    showGroupFilter,
    group: {
      values: groupIds,
      options: groupOptions,
      onValueChange: (values: string[]) => setQuery({ groups: values }),
    },
    user: {
      values: userIds,
      options: userOptions,
      onValueChange: (values: string[]) =>
        setQuery(
          nextUserQuery(values, apiKeyIds, rawApiKeyIds, apiKeyOwnerById),
        ),
    },
    apiKey: {
      values: apiKeyIds,
      options: apiKeyOptions,
      onValueChange: (values: string[]) => setQuery({ gatewayKeys: values }),
    },
  };
}

function withoutNulls(values: readonly (string | null)[]): string[] {
  return values.filter((value): value is string => value !== null);
}

function toOptions(labelMap: ReadonlyMap<string, string>) {
  return [...labelMap].map(([value, label]) => ({ value, label }));
}

function toApiKeyOptions(
  labelMap: ReadonlyMap<string, string>,
  userIds: readonly string[],
  apiKeyOwnerById: ReadonlyMap<string, string | null>,
) {
  if (userIds.length === 0) return toOptions(labelMap);
  const selectedUsers = new Set(userIds);
  const options: { value: string; label: string }[] = [];
  for (const [value, label] of labelMap) {
    const ownerUserId = apiKeyOwnerById.get(value);
    if (
      ownerUserId !== null &&
      ownerUserId !== undefined &&
      selectedUsers.has(ownerUserId)
    ) {
      options.push({ value, label });
    }
  }
  return options;
}

function nextUserQuery(
  users: string[],
  apiKeyIds: string[],
  rawApiKeyIds: readonly string[],
  apiKeyOwnerById: ReadonlyMap<string, string | null>,
) {
  const nextGatewayKeys = filterMatchingGatewayKeys(
    apiKeyIds,
    users,
    apiKeyOwnerById,
  );
  const gatewayKeysChanged =
    nextGatewayKeys.length !== rawApiKeyIds.length ||
    nextGatewayKeys.some((id, index) => id !== rawApiKeyIds[index]);
  return gatewayKeysChanged
    ? { users, gatewayKeys: nextGatewayKeys }
    : { users };
}

/**
 * Keeps selected keys that can still match `userIds`. Keys absent from
 * `apiKeyOwnerById` (custom/deleted IDs, or while labels are still loading)
 * are kept since their owner is unknown.
 */
function filterMatchingGatewayKeys(
  apiKeyIds: string[],
  userIds: readonly string[],
  apiKeyOwnerById: ReadonlyMap<string, string | null>,
): string[] {
  if (userIds.length === 0 || apiKeyIds.length === 0) return apiKeyIds;
  const selectedUsers = new Set(userIds);
  return apiKeyIds.filter((keyId) => {
    if (!apiKeyOwnerById.has(keyId)) return true;
    const ownerUserId = apiKeyOwnerById.get(keyId);
    return (
      ownerUserId !== null &&
      ownerUserId !== undefined &&
      selectedUsers.has(ownerUserId)
    );
  });
}

function anyOf(column: string, values: string[]): FilterState {
  if (values.length === 0) return [];
  return [{ column, operator: "any of", value: values, type: "stringOptions" }];
}

function anyOfArray(column: string, values: string[]): FilterState {
  if (values.length === 0) return [];
  return [{ column, operator: "any of", value: values, type: "arrayOptions" }];
}
