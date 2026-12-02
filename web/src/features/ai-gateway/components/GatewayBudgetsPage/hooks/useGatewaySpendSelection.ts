import { useMemo } from "react";

import {
  GATEWAY_SPEND_TABS,
  type GatewaySpendTab,
} from "@/src/features/ai-gateway/components/GatewayBudgetsPage/constants/gatewaySpendTabs";
import type { useGatewayBudgetsTableState } from "@/src/features/ai-gateway/components/GatewayBudgetsPage/hooks/useGatewayBudgetsTableState";
import { api } from "@/src/utils/api";

const ALL_TAG = "all";

const allLabels = {
  apiKeys: (count: number) => `All ${count} keys`,
  users: (count: number) => `All ${count} users`,
  groups: (count: number) => `All ${count} groups`,
} as const satisfies Record<GatewaySpendTab, (count: number) => string>;

/**
 * What the spend chart filters by: the selected table rows, or under
 * select-all every subject matching the table's search and status, as the
 * server lists them, shown as one tag. For groups, selected groups resolve to
 * their member user IDs and filter the combined spend total.
 */
export function useGatewaySpendSelection(
  organizationId: string,
  tab: GatewaySpendTab,
  table: ReturnType<typeof useGatewayBudgetsTableState>,
) {
  const isGroupsTab = tab === "groups";
  const hasSelection = table.selectAll || table.selectedRows.length > 0;

  const matching = api.aiGateway.listMatchingBudgetSubjects.useQuery(
    {
      orgId: organizationId,
      scope: GATEWAY_SPEND_TABS[tab].scope,
      searchQuery: table.matching.searchQuery,
      userIds: table.matching.userIds,
      groupIds: table.matching.groupIds,
      status: table.matching.status,
    },
    { enabled: table.selectAll && !isGroupsTab },
  );

  const selectedGroupIds = useMemo(
    () => table.selectedRows.map((row) => row.subjectId),
    [table.selectedRows],
  );
  const groupMemberIds = api.aiGateway.listGroupBudgetMemberUserIds.useQuery(
    {
      orgId: organizationId,
      target: table.selectAll
        ? table.matching
        : { type: "ids", groupIds: selectedGroupIds },
    },
    { enabled: isGroupsTab && hasSelection },
  );

  const { refetch: refetchMatching } = matching;
  const { refetch: refetchGroupMembers } = groupMemberIds;

  const selection = useMemo((): GatewaySpendSelection => {
    if (!hasSelection) return { status: "none" };

    if (isGroupsTab) {
      if (groupMemberIds.isError) {
        return {
          status: "error",
          onRetry: () => {
            refetchGroupMembers().catch(() => undefined);
          },
        };
      }
      if (!groupMemberIds.data) return { status: "loading" };
      return {
        status: "selected",
        aggregateOnly: true,
        subjects: groupMemberIds.data.map((userId) => ({
          value: userId,
          label: userId,
        })),
      };
    }

    if (!table.selectAll) {
      return {
        status: "selected",
        subjects: table.selectedRows.map((row) => ({
          value: row.subjectId,
          label: row.name,
        })),
      };
    }
    if (matching.isError) {
      return {
        status: "error",
        onRetry: () => {
          refetchMatching().catch(() => undefined);
        },
      };
    }
    if (!matching.data) return { status: "loading" };
    return {
      status: "selected",
      subjects: matching.data.map(({ id, name }) => ({
        value: id,
        label: name,
      })),
    };
  }, [
    groupMemberIds.data,
    groupMemberIds.isError,
    hasSelection,
    isGroupsTab,
    matching.data,
    matching.isError,
    refetchGroupMembers,
    refetchMatching,
    table.selectAll,
    table.selectedRows,
  ]);

  const tags = table.selectAll
    ? [
        {
          value: ALL_TAG,
          label: allLabels[tab](
            matching.data?.length ?? table.budgets.data?.totalCount ?? 0,
          ),
        },
      ]
    : table.selectedRows.map((row) => ({
        value: row.subjectId,
        label: row.name,
      }));

  const removeTag = (value: string) => {
    if (value === ALL_TAG) {
      table.clearSelection();
      return;
    }
    const row = table.selectedRows.find((row) => row.subjectId === value);
    if (row) table.toggleRow(row.id);
  };

  return { selection, tags, removeTag };
}

/** None shows everyone's spend; a selection, even an empty one, shows only its spend. */
export type GatewaySpendSelection =
  | { status: "none" }
  | { status: "loading" }
  | { status: "error"; onRetry: () => void }
  | {
      status: "selected";
      subjects: { value: string; label: string }[];
      /** When true, show the combined total without breaking down into per-subject series. */
      aggregateOnly?: boolean;
    };
