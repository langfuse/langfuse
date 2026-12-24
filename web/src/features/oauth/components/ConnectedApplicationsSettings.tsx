import { SquareArrowOutUpRight, Trash } from "@langfuse/icons";

import Header from "@/src/components/layouts/header";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { createButtonTableColumn } from "@/src/components/design-system/table/columns/createButtonTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { groupScopes } from "@/src/features/oauth/scopes";
import {
  PermissionSections,
  type PermissionSection,
} from "@/src/features/rbac/components/RolePermissionList";
import { api, type RouterOutputs } from "@/src/utils/api";

type Connection =
  RouterOutputs["oauthConnections"]["list"]["connections"][number];

/** accessLabel names a connection's access as the consent page offers it. */
const accessLabel = (scopes: string[]) =>
  scopes.some((scope) => scope.endsWith(":write"))
    ? "Read and write"
    : "Read only";

const countLabel = (scopes: string[]) =>
  `${scopes.length} ${scopes.length === 1 ? "permission" : "permissions"}`;

/** permissionSections lays granted scopes out in the consent page's sections, with the levels granted per resource. */
function permissionSections(scopes: string[]): PermissionSection[] {
  const sections = new Map<string, PermissionSection>();
  for (const group of groupScopes(scopes)) {
    const section = sections.get(group.section) ?? {
      label: group.section,
      rows: [],
    };
    section.rows.push({
      title: group.label,
      actions: (["read", "write"] as const).filter(
        (level) => group.scopes[level],
      ),
    });
    sections.set(group.section, section);
  }
  return [...sections.values()];
}

/** TwoLines shows a value with a muted detail under it, as the API keys table does. */
function TwoLines({ value, detail }: { value: string; detail: string }) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5 leading-tight">
      <span className="max-w-full truncate" title={value}>
        {value}
      </span>
      <span
        className="text-muted-foreground max-w-full truncate text-[0.625rem] leading-tight"
        title={detail}
      >
        {detail}
      </span>
    </span>
  );
}

/** PermissionsCell shows a connection's access and opens its permissions, as an API key's do. */
function PermissionsCell({ connection }: { connection: Connection }) {
  return (
    <DialogController
      renderDialog={() => (
        <Dialog
          title={connection.clientName}
          description={`${connection.organization.name} · ${countLabel(connection.scopes)}`}
          closeLabel="Close"
          noCapture
        >
          <div className="min-h-0 overflow-y-auto">
            <PermissionSections
              sections={permissionSections(connection.scopes)}
            />
          </div>
        </Dialog>
      )}
    >
      {({ openDialog }) => (
        <button
          type="button"
          onClick={() => openDialog()}
          aria-label={`View ${connection.clientName}'s permissions`}
          className="group/permissions focus-visible:ring-ring flex min-w-0 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2"
        >
          <TwoLines
            value={accessLabel(connection.scopes)}
            detail={countLabel(connection.scopes)}
          />
          <SquareArrowOutUpRight
            size="sm"
            color="muted"
            __rawClassName="shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/permissions:opacity-100"
          />
        </button>
      )}
    </DialogController>
  );
}

const columns = [
  createTableColumn<Connection, string>({
    id: "application",
    header: "Application",
    size: 220,
    sensitive: true,
    accessorFn: (row) => row.clientName,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (_, { row }) => (
      <TwoLines
        value={row.original.clientName}
        detail={row.original.clientHost ?? "Langfuse app"}
      />
    ),
  }),
  createTextTableColumn<Connection>({
    id: "organization",
    header: "Organization",
    size: 130,
    sensitive: true,
    accessorFn: (row) => row.organization.name,
  }),
  createTableColumn<Connection, string>({
    id: "permissions",
    header: "Permissions",
    size: 160,
    accessorFn: (row) => accessLabel(row.scopes),
    loadingCell: <SkeletonText length={14} />,
    renderCell: (_, { row }) => <PermissionsCell connection={row.original} />,
  }),
  createDateTableColumn<Connection>({
    accessorKey: "createdAt",
    header: "Connected",
    size: 140,
    mode: "relative",
    headerTooltip: {
      description: "When you first signed in with it in this organization.",
    },
  }),
  createDateTableColumn<Connection>({
    accessorKey: "lastActiveAt",
    header: "Last active",
    size: 140,
    mode: "relative",
    headerTooltip: {
      description:
        "When it last got a new access token. While in use, it gets one about every 15 minutes.",
    },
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
        text="It loses access now on every device where you signed in. To use it again, sign in from the application."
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
