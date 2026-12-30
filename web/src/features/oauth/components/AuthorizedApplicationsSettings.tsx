import { SquareArrowOutUpRight, Trash } from "@langfuse/icons";
import { createContext, use } from "react";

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
import {
  ACCESS_LABELS,
  groupSections,
  type ScopeSection,
} from "@/src/features/oauth/scopes";
import { PermissionSections } from "@/src/features/rbac/components/PermissionSections";
import { api, type RouterOutputs } from "@/src/utils/api";

type Application =
  RouterOutputs["authorizedApplications"]["list"]["applications"][number];

function accessLabel(sections: ScopeSection[]) {
  if (sections.some((section) => section.scopes.write.length > 0)) {
    return "Read and write";
  }
  if (sections.some((section) => section.scopes.read.length > 0)) {
    return "Read only";
  }
  return "Use models";
}

function countLabel(sections: ScopeSection[]) {
  const count = sections.reduce(
    (total, section) => total + section.resources.length,
    0,
  );
  return `${count} ${count === 1 ? "resource" : "resources"}`;
}

/** TwoLines shows a value with a muted detail under it. */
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

/** OpenPermissionsContext lets a row's permissions button open the page's permissions dialog. */
const OpenPermissionsContext = createContext<
  ((opener: HTMLElement, application: Application) => void) | null
>(null);

/** PermissionsButton shows an application's access and opens its permissions. */
function PermissionsButton({ application }: { application: Application }) {
  const openPermissions = use(OpenPermissionsContext);
  const sections = groupSections(application.scopes);
  return (
    <button
      type="button"
      onClick={(event) => openPermissions?.(event.currentTarget, application)}
      aria-haspopup="dialog"
      className="group/permissions focus-visible:ring-ring flex min-w-0 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2"
    >
      <TwoLines value={accessLabel(sections)} detail={countLabel(sections)} />
      <SquareArrowOutUpRight
        size="sm"
        color="muted"
        __rawClassName="shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/permissions:opacity-100"
      />
    </button>
  );
}

/** PermissionsDialog lists what an application may do, by section. */
function PermissionsDialog({ application }: { application: Application }) {
  const sections = groupSections(application.scopes);
  return (
    <Dialog
      title={application.clientName}
      description={`${application.organization.name} · ${countLabel(sections)}`}
      closeLabel="Close"
      closeOnInteractionOutside
      noCapture
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PermissionSections
          sections={sections.map((section) => ({
            label: section.name,
            rows: section.resources.map((resource) => ({
              title: resource.label,
              actions: resource.access.map((access) => ACCESS_LABELS[access]),
            })),
          }))}
        />
      </div>
    </Dialog>
  );
}

// Defined once, so a cell keeps its element type while a dialog is open and
// the button that opened it gets focus back.
const columns = [
  createTableColumn<Application, string>({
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
  createTextTableColumn<Application>({
    id: "organization",
    header: "Organization",
    size: 130,
    sensitive: true,
    accessorFn: (row) => row.organization.name,
  }),
  createTableColumn<Application, string>({
    id: "permissions",
    header: "Permissions",
    size: 160,
    accessorFn: (row) => accessLabel(groupSections(row.scopes)),
    loadingCell: <SkeletonText length={14} />,
    renderCell: (_, { row }) => (
      <PermissionsButton application={row.original} />
    ),
  }),
  createDateTableColumn<Application>({
    accessorKey: "createdAt",
    header: "Authorized",
    size: 140,
    mode: "relative",
    headerTooltip: {
      description: "When you first signed in with it in this organization.",
    },
  }),
  createDateTableColumn<Application>({
    accessorKey: "lastActiveAt",
    header: "Last active",
    size: 140,
    mode: "relative",
    headerTooltip: {
      description:
        "When it last renewed its access, which it does every few minutes while in use.",
    },
  }),
];

function tableData(list: {
  data?: { applications: Application[] };
  error: { message: string } | null;
}): AsyncTableData<Application[]> {
  if (list.data) return { status: "success", data: list.data.applications };
  if (list.error) return { status: "error", error: list.error.message };
  return { status: "loading" };
}

/**
 * AuthorizedApplicationsSettings lists the tools the user authorized with
 * OAuth, such as MCP clients, in any of their organizations, and lets them
 * revoke one, which ends its tokens at once.
 */
export function AuthorizedApplicationsSettings() {
  const utils = api.useUtils();
  const list = api.authorizedApplications.list.useQuery();
  const revoke = api.authorizedApplications.revoke.useMutation({
    onSuccess: () => utils.authorizedApplications.list.invalidate(),
  });

  return (
    <div className="flex flex-col gap-3">
      <Header title="Authorized applications" />
      <p className="text-muted-foreground text-sm">
        Tools you signed in to Langfuse with, such as MCP clients and coding
        tools. Each one acts as you in one organization and never does more than
        your role allows.
      </p>
      <DialogController<Application>
        renderDialog={({ state }) => <PermissionsDialog application={state} />}
      >
        {({ openDialogFrom }) => (
          <OpenPermissionsContext value={openDialogFrom}>
            <ConfirmationDialogController<Application>
              title={(application) =>
                `Revoke ${application.clientName}'s access to ${application.organization.name}?`
              }
              text="It loses access now on every device where you signed in. To use it again, sign in from the application."
              confirmLabel="Revoke"
              variant="destructive"
              noCapture
              loading={revoke.isPending}
              onConfirm={async (application) => {
                await revoke.mutateAsync({
                  applicationId: application.applicationId,
                  organizationId: application.organization.id,
                });
              }}
            >
              {({ openDialog }) => (
                <TableCard<Application>
                  tableName="oauth-authorized-applications"
                  columns={[
                    ...columns,
                    createButtonTableColumn<Application, string>({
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
                  noResultsMessage="No applications are authorized"
                />
              )}
            </ConfirmationDialogController>
          </OpenPermissionsContext>
        )}
      </DialogController>
    </div>
  );
}
