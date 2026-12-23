import { useCallback, useMemo, type ComponentProps } from "react";
import { format } from "date-fns";
import { Building2, Folder, Pencil, Trash } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import { Avatar } from "@/src/components/design-system/Avatar/Avatar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { type TableProps } from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { ApiKeyExpirationCell } from "@/src/features/apiKeys/components/ApiKeyExpirationCell";
import {
  ApiKeyPermissionsCell,
  type ViewedPermissions,
} from "@/src/features/apiKeys/components/ApiKeyPermissionsCell";
import { ApiKeyTwoLineCell } from "@/src/features/apiKeys/components/ApiKeyTwoLineCell";
import { apiKeyDateFormat } from "@/src/features/apiKeys/constants/apiKeyDateFormat";

/** ServiceAccountApiKeyTable lists the organization's and its projects' API keys */
export function ServiceAccountApiKeyTable({
  onEditName,
  onViewPermissions,
  onDelete,
  ...tableProps
}: Pick<
  ComponentProps<typeof TableCard<ServiceAccountApiKeyRow>>,
  | "data"
  | "loadingRowCount"
  | "tableEmptyState"
  | "orderBy"
  | "setOrderBy"
  | "pagination"
> & {
  onEditName: (apiKey: ServiceAccountApiKeyRow) => void;
  onViewPermissions: (permissions: ViewedPermissions) => void;
  onDelete: (apiKey: ServiceAccountApiKeyRow) => void;
}) {
  const columns = useMemo(
    () =>
      serviceAccountApiKeyColumns({
        onEditName,
        onViewPermissions,
      }),
    [onEditName, onViewPermissions],
  );
  const actions = useCallback<
    NonNullable<TableProps<ServiceAccountApiKeyRow>["actions"]>
  >(
    (apiKey) => [
      {
        id: "delete",
        type: "item",
        title: "Delete API key",
        icon: Trash,
        variant: "destructive",
        disabled: deleteDisabledReason(apiKey.canWrite),
        onClick: () => onDelete(apiKey),
      },
    ],
    [onDelete],
  );

  return (
    <TableCard
      tableName="Service account API keys"
      columnOrderKey="serviceAccountApiKeysColumnOrder-v1"
      columns={columns}
      actions={actions}
      {...tableProps}
    />
  );
}

/** ResourceCell shows the organization or project a key acts on */
function ResourceCell({ resource }: { resource: ApiKeyResource }) {
  return (
    <Tooltip label={resourceTooltip(resource)} placement="top-start">
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex max-w-full min-w-0 cursor-default items-center gap-1"
        >
          <ResourceIcon type={resource.type} />
          <span className="truncate" title={resource.name}>
            {resource.name}
          </span>
        </span>
      )}
    </Tooltip>
  );
}

/** ResourceIcon marks a resource as the organization or a project */
function ResourceIcon({ type }: { type: ApiKeyResourceScope }) {
  if (type === "organization") {
    return <Building2 size="sm" aria-hidden="true" __rawClassName="shrink-0" />;
  }
  return <Folder size="sm" aria-hidden="true" __rawClassName="shrink-0" />;
}

/** CreatedByCell shows who created a key and when */
function CreatedByCell({ apiKey }: { apiKey: ServiceAccountApiKeyRow }) {
  const createdAt = format(apiKey.createdAt, apiKeyDateFormat);
  if (!apiKey.createdBy)
    return <ApiKeyTwoLineCell primary="—" secondary={createdAt} />;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Avatar
        displayName={apiKey.createdBy.name}
        src={apiKey.createdBy.image}
        size="sm"
        shouldShowTooltip={false}
      />
      <ApiKeyTwoLineCell
        primary={apiKey.createdBy.name}
        secondary={createdAt}
      />
    </div>
  );
}

/** serviceAccountApiKeyColumns builds the table's columns in prototype order; ids of sortable ones match the list's sort columns */
function serviceAccountApiKeyColumns({
  onEditName,
  onViewPermissions,
}: {
  onEditName: (apiKey: ServiceAccountApiKeyRow) => void;
  onViewPermissions: (permissions: ViewedPermissions) => void;
}): LangfuseColumnDef<ServiceAccountApiKeyRow>[] {
  return [
    createTextTableColumn<ServiceAccountApiKeyRow>({
      id: "name",
      accessorFn: (apiKey) => apiKey.name || null,
      header: "Name",
      enableResizing: false,
      enableSorting: true,
      nullValue: "—",
      trailingAction: editNameAction(onEditName),
    }),
    createTableColumn<ServiceAccountApiKeyRow, SystemRole>({
      id: "role",
      accessorFn: (apiKey) => apiKey.role,
      header: "Permissions",
      enableResizing: false,
      loadingCell: <SkeletonText length={14} />,
      renderCell: (role, { row }) =>
        role && (
          <ApiKeyPermissionsCell
            role={role}
            scope={row.original.resource.type}
            onViewPermissions={onViewPermissions}
          />
        ),
    }),
    createTableColumn<ServiceAccountApiKeyRow, ApiKeyResource>({
      accessorKey: "resource",
      header: "Resources",
      enableResizing: false,
      loadingCell: <SkeletonText length={12} />,
      renderCell: (resource) =>
        resource && <ResourceCell resource={resource} />,
    }),
    createTableColumn<ServiceAccountApiKeyRow, Date>({
      accessorKey: "expiresAt",
      header: "Expiration",
      hideBelowMd: true,
      enableResizing: false,
      enableSorting: true,
      loadingCell: <SkeletonText length={12} />,
      renderCell: (expiresAt) => (
        <ApiKeyExpirationCell expiresAt={expiresAt ?? null} />
      ),
    }),
    createTableColumn<ServiceAccountApiKeyRow, Date>({
      accessorKey: "createdAt",
      header: "Created By",
      hideBelowMd: true,
      enableResizing: false,
      enableSorting: true,
      loadingCell: <SkeletonText length={14} />,
      renderCell: (_createdAt, { row }) => (
        <CreatedByCell apiKey={row.original} />
      ),
    }),
  ];
}

/** resourceTooltip explains what a key of the resource can reach */
function resourceTooltip(resource: ApiKeyResource): string {
  if (resource.type === "organization") {
    return "Access to every project in the organization. Keeps working when members leave.";
  }
  return `Access to ${resource.name} only. Keeps working when members leave.`;
}

/** editNameAction offers renaming on the keys the viewer may change */
function editNameAction(onEditName: (apiKey: ServiceAccountApiKeyRow) => void) {
  return {
    type: "custom" as const,
    icon: Pencil,
    label: "Edit name",
    onClick: ({ row }: { row: { original: ServiceAccountApiKeyRow } }) =>
      onEditName(row.original),
    hidden: ({ row }: { row: { original: ServiceAccountApiKeyRow } }) =>
      !row.original.canWrite,
  };
}

/** deleteDisabledReason disables delete for a viewer who may not change the key */
function deleteDisabledReason(canWrite: boolean) {
  if (canWrite) return undefined;
  return { reason: "You do not have permission to delete this API key" };
}

/** ServiceAccountApiKeyRow is one organization or project API key */
export type ServiceAccountApiKeyRow = {
  id: string;
  name: string | null;
  role: SystemRole | null;
  resource: ApiKeyResource;
  expiresAt: Date | null;
  createdAt: Date;
  createdBy: { name: string; image?: string } | null;
  /** canWrite reports the viewer may rename and delete the key. */
  canWrite: boolean;
};

type ApiKeyResource =
  | { type: "organization"; name: string }
  | { type: "project"; id: string; name: string };

type ApiKeyResourceScope = ApiKeyResource["type"];
