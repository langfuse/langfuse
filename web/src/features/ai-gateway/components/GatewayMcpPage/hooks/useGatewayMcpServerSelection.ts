import { useMemo } from "react";
import { useStore } from "zustand";

import type { useGatewayMcpServersTableState } from "@/src/features/ai-gateway/hooks/useGatewayMcpServersTableState";
import { api } from "@/src/utils/api";

const ALL_TAG = "all";

/**
 * Resolves the MCP servers selected in the table for the Calls chart filter:
 * either the individually checked rows or, under select-all, every server
 * matching the table's search query. Subscribes directly to `selectionStore` so
 * ticking a row only re-renders the chart, not the page or table.
 */
export function useGatewayMcpServerSelection(
  organizationId: string,
  table: ReturnType<typeof useGatewayMcpServersTableState>,
) {
  const rowSelection = useStore(table.selectionStore, (s) => s.rowSelection);
  const selectAll = useStore(table.selectionStore, (s) => s.selectAll);
  const rows = table.servers.data?.servers;
  const selectedRows = useMemo(
    () => (rows ?? []).filter((row) => rowSelection[row.id]),
    [rows, rowSelection],
  );

  const matching = api.aiGateway.mcp.listMatching.useQuery(
    {
      orgId: organizationId,
      type: table.type,
      searchQuery: table.matching.searchQuery,
    },
    { enabled: selectAll },
  );

  const { refetch } = matching;
  const selection = useMemo((): GatewayMcpServerSelection => {
    if (!selectAll) {
      if (selectedRows.length === 0) return { status: "none" };
      return {
        status: "selected",
        querySelection: {
          type: "ids",
          ids: selectedRows.map((row) => row.id),
        },
        servers: selectedRows.map((row) => ({
          value: row.id,
          label: row.name,
        })),
      };
    }
    if (matching.isError) {
      return {
        status: "error",
        onRetry: () => {
          refetch().catch(() => undefined);
        },
      };
    }
    if (!matching.data) return { status: "loading" };
    return {
      status: "selected",
      querySelection: table.matching,
      servers: matching.data.map(({ id, name }) => ({
        value: id,
        label: name,
      })),
    };
  }, [
    matching.data,
    matching.isError,
    refetch,
    table.matching,
    selectAll,
    selectedRows,
  ]);

  const tags = selectAll
    ? [
        {
          value: ALL_TAG,
          label: `All ${matching.data?.length ?? table.servers.data?.totalCount ?? 0} servers`,
        },
      ]
    : selectedRows.map((row) => ({
        value: row.id,
        label: row.name,
      }));

  const removeTag = (value: string) => {
    if (value === ALL_TAG) {
      table.clearSelection();
      return;
    }
    const row = selectedRows.find((candidate) => candidate.id === value);
    if (row) table.toggleRow(row.id);
  };

  return { selection, tags, removeTag };
}

export type GatewayMcpServerSelection =
  | { status: "none" }
  | { status: "loading" }
  | { status: "error"; onRetry: () => void }
  | {
      status: "selected";
      querySelection:
        | { type: "ids"; ids: string[] }
        | { type: "matching"; searchQuery?: string };
      servers: { value: string; label: string }[];
    };
