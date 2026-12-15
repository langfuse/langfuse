import { Trash } from "@langfuse/icons";
import { type ComponentProps } from "react";

import Header from "@/src/components/layouts/header";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { Table } from "@/src/components/design-system/table/Table";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { api, type RouterOutputs } from "@/src/utils/api";

type Connection =
  RouterOutputs["oauthConnections"]["list"]["connections"][number];

const ACCESS_LABELS: Record<Connection["access"], string> = {
  read: "Read only",
  write: "Read and write",
  gateway: "Call models",
};

const baseColumns = [
  createTextTableColumn<Connection>({
    id: "application",
    header: "Application",
    accessorFn: (row) =>
      [row.clientName, row.clientHost, row.verified ? null : "unverified"]
        .filter(Boolean)
        .join(" · "),
  }),
  createTextTableColumn<Connection>({
    id: "api",
    header: "API",
    accessorFn: (row) => row.api,
  }),
  createTextTableColumn<Connection>({
    id: "access",
    header: "Access",
    accessorFn: (row) => ACCESS_LABELS[row.access],
  }),
  createDateTableColumn<Connection>({
    accessorKey: "createdAt",
    header: "Connected",
    mode: "relative",
  }),
  createDateTableColumn<Connection>({
    accessorKey: "lastUsedAt",
    header: "Last refreshed",
    mode: "relative",
    emptyValue: "Never",
  }),
];

const memberColumn = createTextTableColumn<Connection>({
  id: "member",
  header: "Member",
  accessorFn: (row) => row.user.name ?? row.user.email ?? row.user.id,
});

function tableData(list: {
  data?: { connections: Connection[] };
  error: { message: string } | null;
}): ComponentProps<typeof Table<Connection>>["data"] {
  if (list.data) return { status: "success", data: list.data.connections };
  if (list.error) return { status: "error", error: list.error.message };
  return { status: "loading" };
}

/**
 * ConnectedApplicationsSettings lists the tools members connected to the
 * organization with OAuth, such as MCP clients, and lets them disconnect one,
 * which revokes its tokens at once.
 */
export function ConnectedApplicationsSettings({ orgId }: { orgId: string }) {
  const utils = api.useUtils();
  const list = api.oauthConnections.list.useQuery({ orgId });
  const revoke = api.oauthConnections.revoke.useMutation({
    onSuccess: () => utils.oauthConnections.list.invalidate({ orgId }),
  });

  const canManage = list.data?.canManage ?? false;
  const columns = canManage
    ? [baseColumns[0], memberColumn, ...baseColumns.slice(1)]
    : baseColumns;

  return (
    <div className="flex flex-col gap-3">
      <Header title="Connected applications" />
      <p className="text-muted-foreground text-sm">
        {canManage
          ? "Tools that members signed in to this organization with, such as MCP clients and coding tools. Each one acts as its member and never does more than their role allows."
          : "Tools you signed in to this organization with, such as MCP clients and coding tools. Each one acts as you and never does more than your role allows."}
      </p>
      <ConfirmationDialogController<Connection>
        title={(connection) => `Disconnect ${connection.clientName}?`}
        text="Its access ends now. To use it again, sign in from the application."
        confirmLabel="Disconnect"
        variant="destructive"
        loading={revoke.isPending}
        onConfirm={async (connection) => {
          await revoke.mutateAsync({ orgId, grantId: connection.id });
        }}
      >
        {({ openDialog }) => (
          <Table<Connection>
            tableName="oauth-connected-applications"
            columns={columns}
            data={tableData(list)}
            noResultsMessage="No applications are connected"
            actions={(connection) => [
              {
                type: "item",
                id: "disconnect",
                title: "Disconnect",
                icon: Trash,
                variant: "destructive",
                disabled:
                  canManage || connection.user.id === list.data?.currentUserId
                    ? undefined
                    : {
                        reason:
                          "Only admins can disconnect others' applications",
                      },
                onClick: () => openDialog(connection),
              },
            ]}
          />
        )}
      </ConfirmationDialogController>
    </div>
  );
}
