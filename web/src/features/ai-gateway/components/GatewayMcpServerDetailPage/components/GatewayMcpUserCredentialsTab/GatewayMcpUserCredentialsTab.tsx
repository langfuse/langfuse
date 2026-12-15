import { Trash } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import { Button } from "@/src/components/design-system/Button/Button";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpUserCredentialsTabProps = {
  isOAuth?: boolean;
  data: AsyncTableData<GatewayMcpUserCredentialRow[]>;
  search: { value: string; onChange: (value: string) => void };
  pagination: PaginationBarProps;
  selectColumn: LangfuseColumnDef<GatewayMcpUserCredentialRow>;
  selectedCount: number;
  isRevoking: boolean;
  onRequestRevokeRow: (row: GatewayMcpUserCredentialRow) => void;
  onRequestBulkRevoke: () => void;
};

const userColumn = createUserTableColumn<GatewayMcpUserCredentialRow>({
  accessorFn: (row) => row.user,
  id: "user",
  header: "User",
  variant: "avatar",
  size: 280,
  minSize: 180,
  enableResizing: false,
});

const apiKeyCredentialColumn = createTextTableColumn<
  GatewayMcpUserCredentialRow,
  string | null
>({
  accessorFn: (row) => row.displaySecretKey,
  id: "credential",
  header: "Credential",
  variant: "code",
  sensitive: true,
  size: 220,
  minSize: 140,
  enableResizing: false,
  mapValue: (displaySecretKey) => `API key ${displaySecretKey ?? "..."}`,
});

const oauthCredentialColumn = createTextTableColumn<
  GatewayMcpUserCredentialRow,
  Date | null
>({
  accessorFn: (row) => row.expiresAt,
  id: "credential",
  header: "Credential",
  size: 240,
  minSize: 160,
  enableResizing: false,
  mapValue: (expiresAt) => {
    if (!expiresAt || Number.isNaN(expiresAt.getTime())) {
      return "OAuth connected";
    }
    return `OAuth · Expires ${expiresAt.toLocaleString()}`;
  },
});

const addedColumn = createDateTableColumn<GatewayMcpUserCredentialRow>({
  accessorFn: (row) => row.createdAt,
  id: "added",
  header: "Added",
  size: 160,
  minSize: 120,
  enableResizing: false,
});

const API_KEY_STATIC_COLUMNS: LangfuseColumnDef<GatewayMcpUserCredentialRow>[] =
  [userColumn, apiKeyCredentialColumn, addedColumn];

const OAUTH_STATIC_COLUMNS: LangfuseColumnDef<GatewayMcpUserCredentialRow>[] = [
  userColumn,
  oauthCredentialColumn,
  addedColumn,
];

export function GatewayMcpUserCredentialsTab({
  isOAuth = false,
  data,
  search,
  pagination,
  selectColumn,
  selectedCount,
  isRevoking,
  onRequestRevokeRow,
  onRequestBulkRevoke,
}: GatewayMcpUserCredentialsTabProps) {
  const isFiltered = search.value.trim().length > 0;
  const staticColumns = isOAuth ? OAUTH_STATIC_COLUMNS : API_KEY_STATIC_COLUMNS;
  const revokeColumn = createTableColumn<GatewayMcpUserCredentialRow, string>({
    accessorFn: (row) => row.id,
    id: "revoke",
    header: "",
    size: 136,
    enableResizing: false,
    headerClassName: "text-right",
    cellClassName: "text-right",
    loadingCell: (
      <div className="flex w-full items-center justify-end">
        <div className="bg-skeleton h-7 w-24 rounded-md" />
      </div>
    ),
    renderCell: (_value, { row }) => (
      <div className="ml-auto flex items-center justify-end">
        <Button
          type="button"
          variant="destructive"
          size="sm"
          icon={Trash}
          text={isOAuth ? "Revoke" : "Revoke key"}
          disabled={isRevoking}
          onClick={() => onRequestRevokeRow(row.original)}
        />
      </div>
    ),
  });

  return (
    <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-3 p-4">
      <p className="text-muted-foreground text-xs">
        {isOAuth
          ? "OAuth connections users authorized for this server. Revoking deletes the stored tokens; the user has to sign in again before their next call."
          : "Credentials users stored for this server (API keys). Revoking deletes the stored credential; the user has to add it again before their next call."}
      </p>

      <TableCard
        tableName="gateway-mcp-user-credentials"
        height="fill"
        columns={[selectColumn, ...staticColumns, revokeColumn]}
        data={data}
        search={{ ...search, placeholder: "Search users" }}
        pagination={pagination}
        toolbarActions={
          selectedCount > 0
            ? [
                {
                  id: "revoke-selected",
                  label: `Revoke selected (${selectedCount})`,
                  variant: "destructive",
                  size: "sm",
                  icon: <Trash size="sm" />,
                  disabled: isRevoking,
                  onClick: onRequestBulkRevoke,
                },
              ]
            : undefined
        }
        noResultsMessage={
          isFiltered
            ? "No user credentials match your search."
            : "No user credentials stored yet."
        }
      />
    </div>
  );
}
