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

const LEVEL_LABELS: Record<Connection["permissions"][number]["level"], string> =
  { read: "read", write: "read and write", allow: "" };

const describePermissions = (row: Connection) =>
  row.permissions
    .map(({ label, level }) =>
      LEVEL_LABELS[level] ? `${label}: ${LEVEL_LABELS[level]}` : label,
    )
    .join(", ");

const columns = [
  createTextTableColumn<Connection>({
    id: "application",
    header: "Application",
    size: 220,
    sensitive: true,
    accessorFn: (row) =>
      [
        row.clientName,
        row.clientHost,
        row.verified ? null : "unverified",
        row.signIns > 1 ? `${row.signIns} sign-ins` : null,
      ]
        .filter(Boolean)
        .join(" · "),
  }),
  createTextTableColumn<Connection>({
    id: "organization",
    header: "Organization",
    size: 130,
    sensitive: true,
    accessorFn: (row) => row.organization.name,
  }),
  createTextTableColumn<Connection>({
    id: "permissions",
    header: "Permissions",
    size: 240,
    accessorFn: describePermissions,
    tooltip: ({ row }) =>
      row.original.permissions.length > 1
        ? describePermissions(row.original)
        : undefined,
  }),
  createDateTableColumn<Connection>({
    accessorKey: "createdAt",
    header: "Connected",
    size: 105,
    mode: "relative",
  }),
  createDateTableColumn<Connection>({
    accessorKey: "lastActiveAt",
    header: "Last active",
    size: 105,
    mode: "relative",
  }),
];

function tableData(list: {
  data?: { connections: Connection[] };
  error: { message: string } | null;
}): ComponentProps<typeof Table<Connection>>["data"] {
  if (list.data) return { status: "success", data: list.data.connections };
  if (list.error) return { status: "error", error: list.error.message };
  return { status: "loading" };
}

/**
 * ConnectedApplicationsSettings lists the tools the user connected to Langfuse
 * with OAuth, such as MCP clients, in any of their organizations, and lets them
 * disconnect one, which revokes its tokens at once.
 */
export function ConnectedApplicationsSettings() {
  const utils = api.useUtils();
  const list = api.oauthConnections.list.useQuery();
  const revoke = api.oauthConnections.revoke.useMutation({
    onSuccess: () => utils.oauthConnections.list.invalidate(),
  });

  return (
    <div className="flex flex-col gap-3">
      <Header title="Connected applications" />
      <p className="text-muted-foreground text-sm">
        Tools you signed in to Langfuse with, such as MCP clients and coding
        tools. Each one acts as you in one organization and never does more than
        your role allows.
      </p>
      <ConfirmationDialogController<Connection>
        title={(connection) =>
          `Disconnect ${connection.clientName} from ${connection.organization.name}?`
        }
        text={(connection) =>
          `${connection.signIns > 1 ? `All ${connection.signIns} sign-ins lose` : "It loses"} access now. To use it again, sign in from the application.`
        }
        confirmLabel="Disconnect"
        variant="destructive"
        noCapture
        loading={revoke.isPending}
        onConfirm={async (connection) => {
          await revoke.mutateAsync({
            applicationId: connection.applicationId,
            organizationId: connection.organization.id,
          });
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
                onClick: () => openDialog(connection),
              },
            ]}
          />
        )}
      </ConfirmationDialogController>
    </div>
  );
}
