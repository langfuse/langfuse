import { Trash } from "@langfuse/icons";

import { TableCard } from "@/src/components/TableCard/TableCard";
import type { PaginationBarProps } from "@/src/components/design-system/PaginationBar/PaginationBar";
import type { AsyncTableData } from "@/src/components/design-system/table/Table";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpUserCredentialRevokeTarget = {
  userIds: string[];
  label: string;
};

export type GatewayMcpUserCredentialsTabProps = {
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

const credentialColumn = createTextTableColumn<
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

const addedColumn = createDateTableColumn<GatewayMcpUserCredentialRow>({
  accessorFn: (row) => row.createdAt,
  id: "added",
  header: "Added",
  size: 160,
  minSize: 120,
  enableResizing: false,
});

const STATIC_COLUMNS: LangfuseColumnDef<GatewayMcpUserCredentialRow>[] = [
  userColumn,
  credentialColumn,
  addedColumn,
];

export function GatewayMcpUserCredentialsTab({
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

  return (
    <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-3 p-4">
      <p className="text-muted-foreground text-xs">
        Credentials users stored for this server (API keys). Revoking deletes
        the stored credential; the user has to add it again before their next
        call.
      </p>

      <TableCard
        tableName="gateway-mcp-user-credentials"
        height="fill"
        columns={[selectColumn, ...STATIC_COLUMNS]}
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
        actions={(row) => [
          {
            id: "revoke",
            type: "item",
            title: "Revoke key",
            icon: Trash,
            variant: "destructive",
            disabled: isRevoking
              ? { reason: "Revoking credentials..." }
              : undefined,
            onClick: () => onRequestRevokeRow(row),
          },
        ]}
        noResultsMessage={
          isFiltered
            ? "No user credentials match your search."
            : "No user credentials stored yet."
        }
      />
    </div>
  );
}
