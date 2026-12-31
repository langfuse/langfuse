import { useCallback, useMemo, type ComponentProps } from "react";
import { format } from "date-fns";
import { Pencil, Trash } from "@langfuse/icons";

import { type SystemRole } from "@langfuse/shared/src/db";

import { Avatar } from "@/src/components/design-system/Avatar/Avatar";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { type TableProps } from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { ApiKeyNameCell } from "@/src/features/apiKeys/components/ApiKeyNameCell";
import { ApiKeyExpirationCell } from "@/src/features/apiKeys/components/ApiKeyExpirationCell";
import {
  ApiKeyPermissionsCell,
  type ViewedPermissions,
} from "@/src/features/apiKeys/components/ApiKeyPermissionsCell";
import { apiKeyDateFormat } from "@/src/features/apiKeys/constants/apiKeyDateFormat";
import { type PermissionLimit } from "@/src/features/rbac/components/RolePermissionList";

/** UserApiKeyTable lists the user API keys the viewer may see, each acting with its owner's permissions */
export function UserApiKeyTable({
  onEditName,
  onViewPermissions,
  onDelete,
  ...tableProps
}: Pick<
  ComponentProps<typeof TableCard<UserApiKeyRow>>,
  | "data"
  | "loadingRowCount"
  | "tableEmptyState"
  | "orderBy"
  | "setOrderBy"
  | "pagination"
> & {
  onEditName: (apiKey: UserApiKeyRow) => void;
  onViewPermissions: (permissions: ViewedPermissions) => void;
  onDelete: (apiKey: UserApiKeyRow) => void;
}) {
  const columns = useMemo(
    () => userApiKeyColumns(onViewPermissions),
    [onViewPermissions],
  );
  const actions = useCallback<
    NonNullable<TableProps<UserApiKeyRow>["actions"]>
  >(
    (apiKey) => [
      {
        id: "edit-name",
        type: "item",
        title: "Edit name",
        icon: Pencil,
        disabled: editNameDisabledReason(apiKey),
        onClick: () => onEditName(apiKey),
      },
      {
        id: "delete",
        type: "item",
        title: "Delete API key",
        icon: Trash,
        variant: "destructive",
        disabled: deleteDisabledReason(apiKey),
        onClick: () => onDelete(apiKey),
      },
    ],
    [onEditName, onDelete],
  );

  return (
    <TableCard
      tableName="User API keys"
      columnOrderKey="userApiKeysColumnOrder-v1"
      columns={columns}
      actions={actions}
      {...tableProps}
    />
  );
}

/** OwnerCell shows the user a key acts as, explaining that it acts with their permissions */
function OwnerCell({ apiKey }: { apiKey: UserApiKeyRow }) {
  const owner = apiKey.owner;
  if (!owner)
    return <span className="text-muted-foreground">Former member</span>;
  return (
    <Tooltip label={ownerTooltip(apiKey)} placement="top-start">
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="inline-flex max-w-full min-w-0 cursor-default items-center gap-2"
        >
          <Avatar
            displayName={owner.name}
            src={owner.image}
            size="sm"
            shouldShowTooltip={false}
          />
          <span className="truncate" title={owner.name}>
            {owner.name}
          </span>
        </span>
      )}
    </Tooltip>
  );
}

/** userApiKeyColumns builds the table's columns in prototype order; ids of sortable ones match the list's sort columns */
function userApiKeyColumns(
  onViewPermissions: (permissions: ViewedPermissions) => void,
): LangfuseColumnDef<UserApiKeyRow>[] {
  return [
    createTableColumn<UserApiKeyRow, string>({
      id: "name",
      accessorFn: (apiKey) => apiKey.name ?? "",
      header: "Name",
      enableResizing: false,
      enableSorting: true,
      loadingCell: <SkeletonText length={16} />,
      renderCell: (_name, { row }) => (
        <ApiKeyNameCell
          name={row.original.name}
          displaySecretKey={row.original.displaySecretKey}
        />
      ),
    }),
    createTableColumn<UserApiKeyRow, SystemRole>({
      id: "role",
      accessorFn: (apiKey) => apiKey.role,
      header: "Permissions",
      enableResizing: false,
      loadingCell: <SkeletonText length={14} />,
      renderCell: (role, { row }) =>
        role && (
          <ApiKeyPermissionsCell
            role={role}
            scope="organization"
            limit={row.original.limit}
            onViewPermissions={onViewPermissions}
          />
        ),
    }),
    createTableColumn<UserApiKeyRow, UserApiKeyRow["owner"]>({
      id: "user",
      accessorFn: (apiKey) => apiKey.owner,
      header: "User",
      enableResizing: false,
      loadingCell: <SkeletonText length={12} />,
      renderCell: (_owner, { row }) => <OwnerCell apiKey={row.original} />,
    }),
    createTableColumn<UserApiKeyRow, Date>({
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
    createTableColumn<UserApiKeyRow, Date>({
      accessorKey: "createdAt",
      header: "Created",
      hideBelowMd: true,
      enableResizing: false,
      enableSorting: true,
      loadingCell: <SkeletonText length={10} />,
      renderCell: (createdAt) =>
        createdAt && (
          <span className="whitespace-nowrap">
            {format(createdAt, apiKeyDateFormat)}
          </span>
        ),
    }),
  ];
}

/** ownerTooltip explains whose permissions a key acts with */
function ownerTooltip(apiKey: UserApiKeyRow): string {
  if (apiKey.isOwn) {
    return "Your personal key. Acts with your permissions and stops working if you leave the organization.";
  }
  return `Personal key for ${apiKey.owner?.name}. Acts with their permissions and stops working if they leave the organization.`;
}

/** editNameDisabledReason lets only a key's owner rename it */
function editNameDisabledReason(apiKey: UserApiKeyRow) {
  if (apiKey.isOwn) return undefined;
  return { reason: "Only the key's owner can rename it" };
}

/** deleteDisabledReason blocks deleting a key whose owner is gone, since deletes are addressed by owner */
function deleteDisabledReason(apiKey: UserApiKeyRow) {
  if (apiKey.ownerId) return undefined;
  return { reason: "This key's owner is no longer a member" };
}

/** UserApiKeyRow is one user API key with the user it acts as */
export type UserApiKeyRow = {
  id: string;
  name: string | null;
  displaySecretKey: string;
  role: SystemRole | null;
  owner: { name: string; image?: string } | null;
  /** ownerId is the user the key acts as, unset once that user is gone. */
  ownerId?: string;
  isOwn: boolean;
  /** limit withholds the role's permissions its owner lacks. */
  limit?: PermissionLimit;
  expiresAt: Date | null;
  createdAt: Date;
};
