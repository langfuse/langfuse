import { useCallback, useMemo, type ComponentProps } from "react";
import { format, formatDistanceToNow } from "date-fns";
import {
  Building2,
  Folder,
  Pencil,
  SquareArrowOutUpRight,
  Trash,
} from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import { Avatar } from "@/src/components/design-system/Avatar/Avatar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { type TableProps } from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { apiKeyPermissionSetDisplay } from "@/src/features/apiKey/fns/apiKeyPermissionSetDisplay";
import { apiKeyResourceKinds } from "@/src/features/apiKey/fns/apiKeyResourceKinds";
import { isApiKeyExpired } from "@/src/features/apiKey/helpers/isApiKeyExpired";
import { rolePermissionCountLabel } from "@/src/features/rbac/components/RolePermissionList";

const dateFormat = "MMM d, yyyy";

/** ServiceAccountApiKeyTable lists the organization's and its projects' API keys */
export function ServiceAccountApiKeyTable({
  hasWriteAccess,
  onEditName,
  onViewPermissions,
  onDelete,
  ...tableProps
}: Pick<
  ComponentProps<typeof TableCard<ServiceAccountApiKeyRow>>,
  | "data"
  | "loadingRowCount"
  | "noResultsMessage"
  | "orderBy"
  | "setOrderBy"
  | "pagination"
  | "toolbarContent"
> & {
  hasWriteAccess: boolean;
  onEditName: (apiKey: ServiceAccountApiKeyRow) => void;
  onViewPermissions: (permissions: ViewedPermissions) => void;
  onDelete: (apiKey: ServiceAccountApiKeyRow) => void;
}) {
  const columns = useMemo(
    () =>
      serviceAccountApiKeyColumns({
        hasWriteAccess,
        onEditName,
        onViewPermissions,
      }),
    [hasWriteAccess, onEditName, onViewPermissions],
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
        disabled: deleteDisabledReason(hasWriteAccess),
        onClick: () => onDelete(apiKey),
      },
    ],
    [hasWriteAccess, onDelete],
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

/** PermissionsCell shows a key's permission set and opens its permissions on click */
function PermissionsCell({
  role,
  scope,
  onViewPermissions,
}: {
  role: SystemRole;
  scope: ApiKeyResourceScope;
  onViewPermissions: (permissions: ViewedPermissions) => void;
}) {
  const permissionSet = apiKeyPermissionSetDisplay(role, scope);
  const countLabel = rolePermissionCountLabel(role, apiKeyResourceKinds(scope));

  return (
    <button
      type="button"
      onClick={() => onViewPermissions({ role, scope })}
      aria-label={`View ${permissionSet?.name ?? countLabel}`}
      className="group/permissions focus-visible:ring-ring flex min-w-0 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2"
    >
      <span className="flex min-w-0 flex-col items-start gap-0.5 leading-tight">
        {permissionSet && (
          <span className="max-w-full truncate" title={permissionSet.name}>
            {permissionSet.name}
          </span>
        )}
        <span
          className="text-muted-foreground max-w-full truncate text-[0.625rem] leading-tight"
          title={countLabel}
        >
          {countLabel}
        </span>
      </span>
      <SquareArrowOutUpRight
        size="sm"
        color="muted"
        __rawClassName="shrink-0 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/permissions:opacity-100"
      />
    </button>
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

/** ExpirationCell shows when a key expires and how far away that is */
function ExpirationCell({ expiresAt }: { expiresAt: Date | null }) {
  if (!expiresAt) {
    return <span className="text-muted-foreground">No expiration</span>;
  }
  if (isApiKeyExpired(expiresAt)) {
    return (
      <span className="text-muted-foreground whitespace-nowrap">
        Expired {format(expiresAt, dateFormat)}
      </span>
    );
  }
  return (
    <TwoLineCell
      primary={format(expiresAt, dateFormat)}
      secondary={formatDistanceToNow(expiresAt, { addSuffix: true })}
    />
  );
}

/** CreatedByCell shows who created a key and when */
function CreatedByCell({ apiKey }: { apiKey: ServiceAccountApiKeyRow }) {
  const createdAt = format(apiKey.createdAt, dateFormat);
  if (!apiKey.createdBy)
    return <TwoLineCell primary="—" secondary={createdAt} />;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Avatar
        displayName={apiKey.createdBy.name}
        src={apiKey.createdBy.image}
        size="sm"
        shouldShowTooltip={false}
      />
      <TwoLineCell primary={apiKey.createdBy.name} secondary={createdAt} />
    </div>
  );
}

/** TwoLineCell stacks a value over a muted detail line */
function TwoLineCell({
  primary,
  secondary,
}: {
  primary: string;
  secondary: string;
}) {
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="truncate" title={primary}>
        {primary}
      </span>
      <span className="text-muted-foreground text-[0.625rem] whitespace-nowrap">
        {secondary}
      </span>
    </span>
  );
}

/** serviceAccountApiKeyColumns builds the table's columns in prototype order; ids of sortable ones match the list's sort columns */
function serviceAccountApiKeyColumns({
  hasWriteAccess,
  onEditName,
  onViewPermissions,
}: {
  hasWriteAccess: boolean;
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
      trailingAction: editNameAction(hasWriteAccess, onEditName),
    }),
    createTableColumn<ServiceAccountApiKeyRow, SystemRole>({
      id: "role",
      accessorFn: (apiKey) => apiKey.role,
      header: "Permissions",
      enableResizing: false,
      loadingCell: <SkeletonText length={14} />,
      renderCell: (role, { row }) =>
        role && (
          <PermissionsCell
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
        <ExpirationCell expiresAt={expiresAt ?? null} />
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

/** editNameAction offers renaming to a viewer who may change keys */
function editNameAction(
  hasWriteAccess: boolean,
  onEditName: (apiKey: ServiceAccountApiKeyRow) => void,
) {
  if (!hasWriteAccess) return undefined;
  return {
    type: "custom" as const,
    icon: Pencil,
    label: "Edit name",
    onClick: ({ row }: { row: { original: ServiceAccountApiKeyRow } }) =>
      onEditName(row.original),
  };
}

/** deleteDisabledReason disables delete for a viewer who may not change the key */
function deleteDisabledReason(hasWriteAccess: boolean) {
  if (hasWriteAccess) return undefined;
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
};

/** ViewedPermissions is the role whose permissions the popup shows, for a key of the scope */
export type ViewedPermissions = {
  role: SystemRole;
  scope: ApiKeyResourceScope;
};

type ApiKeyResource =
  | { type: "organization"; name: string }
  | { type: "project"; id: string; name: string };

type ApiKeyResourceScope = ApiKeyResource["type"];
