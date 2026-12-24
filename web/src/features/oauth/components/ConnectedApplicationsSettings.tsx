import { Trash } from "@langfuse/icons";

import Header from "@/src/components/layouts/header";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { createButtonTableColumn } from "@/src/components/design-system/table/columns/createButtonTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { api, type RouterOutputs } from "@/src/utils/api";

type Connection =
  RouterOutputs["oauthConnections"]["list"]["connections"][number];

const LEVEL_LABELS = { read: "read", write: "read and write" } as const;

/** describePermissions reads e.g. "Prompts: read and write, Traces and sessions: read". */
const describePermissions = (row: Connection) =>
  row.permissions
    .map(({ label, level }) => `${label}: ${LEVEL_LABELS[level]}`)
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
    size: 200,
    accessorFn: describePermissions,
    tooltip: ({ row }) =>
      row.original.permissions.length > 1
        ? describePermissions(row.original)
        : undefined,
  }),
  createDateTableColumn<Connection>({
    accessorKey: "createdAt",
    header: "Connected",
    size: 140,
    mode: "relative",
  }),
  createDateTableColumn<Connection>({
    accessorKey: "lastActiveAt",
    header: "Last active",
    size: 140,
    mode: "relative",
  }),
];

function tableData(list: {
  data?: { connections: Connection[] };
  error: { message: string } | null;
}): AsyncTableData<Connection[]> {
  if (list.data) return { status: "success", data: list.data.connections };
  if (list.error) return { status: "error", error: list.error.message };
  return { status: "loading" };
}

/**
 * ConnectedApplicationsSettings lists the tools the user connected to Langfuse
 * with OAuth, such as MCP clients, in any of their organizations, and lets them
 * revoke one, which ends its tokens at once.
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
          `Revoke ${connection.clientName}'s access to ${connection.organization.name}?`
        }
        text={(connection) =>
          `${connection.signIns > 1 ? `All ${connection.signIns} sign-ins lose` : "It loses"} access now. To use it again, sign in from the application.`
        }
        confirmLabel="Revoke"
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
          <TableCard<Connection>
            tableName="oauth-connected-applications"
            columns={[
              ...columns,
              createButtonTableColumn<Connection, string>({
                id: "revoke",
                header: "",
                size: 110,
                cellClassName: "text-right",
                accessorFn: (row) => row.id,
                getButton: ({ row }) => ({
                  text: "Revoke",
                  variant: "outline",
                  icon: Trash,
                  disabled: revoke.isPending,
                  onClick: () => openDialog(row.original),
                }),
              }),
            ]}
            data={tableData(list)}
            noResultsMessage="No applications are connected"
          />
        )}
      </ConfirmationDialogController>
    </div>
  );
}
