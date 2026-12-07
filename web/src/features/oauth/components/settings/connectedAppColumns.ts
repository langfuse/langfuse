import { useCallback, useMemo } from "react";
import { Unplug } from "@langfuse/icons";

import {
  type AsyncTableData,
  type TableProps,
} from "@/src/components/design-system/table/Table";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { type RouterOutput } from "@/src/utils/types";

export type ConnectedAppRow = RouterOutput["oauth"]["myConnectedApps"][number];

const ACCESS_LABELS: Record<ConnectedAppRow["access"], string> = {
  read: "Read only",
  write: "Read and write",
};

const STATUS_BADGES = {
  active: { value: "Active", variant: "success" },
  pending: { value: "Signing in", variant: "warning" },
  expired: { value: "Expired", variant: "destructive" },
} as const satisfies Record<
  ConnectedAppRow["status"],
  { value: string; variant: "success" | "warning" | "destructive" }
>;

/** connectedAppColumns frames a table-specific column (project or member) with the app name before it and the grant details after it. */
export function connectedAppColumns(
  contextColumn: LangfuseColumnDef<ConnectedAppRow>,
): LangfuseColumnDef<ConnectedAppRow>[] {
  return [
    createTextTableColumn<ConnectedAppRow>({
      id: "app",
      accessorFn: (row) => row.client.name,
      header: "App",
      enableResizing: false,
      tooltip: ({ row }) =>
        `Sends you back to ${row.original.client.redirectTargets.join(", ")}. Client ID ${row.original.client.clientId}`,
    }),
    contextColumn,
    createBadgeTableColumn<ConnectedAppRow>({
      id: "access",
      accessorFn: (row) => ACCESS_LABELS[row.access],
      header: "Access",
      enableResizing: false,
    }),
    createBadgeTableColumn<ConnectedAppRow>({
      id: "status",
      accessorFn: (row) => row.status,
      header: "Status",
      enableResizing: false,
      range: "semantic",
      getBadge: (_, { row }) => STATUS_BADGES[row.original.status],
    }),
    createDateTableColumn<ConnectedAppRow>({
      accessorKey: "createdAt",
      header: "Connected",
      hideBelowMd: true,
      enableResizing: false,
    }),
    createDateTableColumn<ConnectedAppRow>({
      accessorKey: "lastUsedAt",
      header: "Last used",
      mode: "relative",
      emptyValue: "Never",
      enableResizing: false,
    }),
  ];
}

/** useDisconnectAction is the row action that opens the disconnect dialog, disabled where the viewer may not revoke the grant. */
export function useDisconnectAction(
  canDisconnect: (app: ConnectedAppRow) => boolean,
  onDisconnect: (app: ConnectedAppRow) => void,
) {
  return useCallback<NonNullable<TableProps<ConnectedAppRow>["actions"]>>(
    (app) => [
      {
        id: "disconnect",
        type: "item",
        title: "Disconnect",
        icon: Unplug,
        variant: "destructive",
        disabled: canDisconnect(app)
          ? undefined
          : {
              reason:
                "You need permission to manage project members to disconnect other members' apps",
            },
        onClick: () => onDisconnect(app),
      },
    ],
    [canDisconnect, onDisconnect],
  );
}

/** useConnectedAppsTableData maps the settings queries onto the table's loading, error and success states. */
export function useConnectedAppsTableData(query: {
  data: ConnectedAppRow[] | undefined;
  isLoading: boolean;
  isError: boolean;
}): AsyncTableData<ConnectedAppRow[]> {
  const { data, isLoading, isError } = query;
  return useMemo(() => {
    if (isLoading) return { status: "loading" };
    if (isError) return { status: "error", error: "Failed to load apps" };
    return { status: "success", data: data ?? [] };
  }, [data, isError, isLoading]);
}
