import { useMemo, useState } from "react";
import { Trash2 } from "@langfuse/icons";
import type { ColumnDef } from "@tanstack/react-table";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { TableCardContainer } from "@/src/components/layouts/TableCardContainer";
import type { GatewayMcpUserCredentialRow } from "@/src/features/ai-gateway/types/gatewayMcpServer";

export type GatewayMcpUserCredentialRevokeTarget = {
  userIds: string[];
  label: string;
};

export type GatewayMcpUserCredentialsTabProps = {
  isLoading: boolean;
  credentials: readonly GatewayMcpUserCredentialRow[];
  error: string | null;
  isRevoking: boolean;
  onRequestRevoke: (target: GatewayMcpUserCredentialRevokeTarget) => void;
};

export function GatewayMcpUserCredentialsTab({
  isLoading,
  credentials,
  error,
  isRevoking,
  onRequestRevoke,
}: GatewayMcpUserCredentialsTabProps) {
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);

  const validSelectedUserIds = useMemo(() => {
    const present = new Set(credentials.map((row) => row.userId));
    return selectedUserIds.filter((id) => present.has(id));
  }, [credentials, selectedUserIds]);

  const allSelected =
    credentials.length > 0 &&
    validSelectedUserIds.length === credentials.length;
  const someSelected =
    validSelectedUserIds.length > 0 &&
    validSelectedUserIds.length < credentials.length;

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedUserIds([]);
    } else {
      setSelectedUserIds(credentials.map((row) => row.userId));
    }
  };

  const handleToggleOne = (userId: string) => {
    setSelectedUserIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId],
    );
  };

  const handleBulkRevokeClick = () => {
    onRequestRevoke({
      userIds: validSelectedUserIds,
      label: `${validSelectedUserIds.length} users`,
    });
  };

  const handleSingleRevoke = (row: GatewayMcpUserCredentialRow) => {
    onRequestRevoke({
      userIds: [row.userId],
      label: row.user.name ?? row.user.email ?? "this user",
    });
  };

  const tableData = toCredentialsTableData(isLoading, error, credentials);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">
          Credentials users stored for this server (API keys). Revoking deletes
          the stored credential; the user has to add it again before their next
          call.
        </p>
        {validSelectedUserIds.length > 0 ? (
          <Button
            type="button"
            variant="destructive"
            size="sm"
            icon={Trash2}
            text={`Revoke selected (${validSelectedUserIds.length})`}
            disabled={isRevoking}
            onClick={handleBulkRevokeClick}
          />
        ) : null}
      </div>

      <CredentialsTabBody
        isLoading={isLoading}
        credentials={credentials}
        error={error}
        tableData={tableData}
        selectedUserIds={validSelectedUserIds}
        allSelected={allSelected}
        someSelected={someSelected}
        isRevoking={isRevoking}
        onToggleAll={handleToggleAll}
        onToggleOne={handleToggleOne}
        onRevokeRow={handleSingleRevoke}
      />
    </div>
  );
}

type CredentialsTabBodyProps = {
  isLoading: boolean;
  credentials: readonly GatewayMcpUserCredentialRow[];
  error: string | null;
  tableData: AsyncTableData<GatewayMcpUserCredentialRow[]>;
  selectedUserIds: readonly string[];
  allSelected: boolean;
  someSelected: boolean;
  isRevoking: boolean;
  onToggleAll: () => void;
  onToggleOne: (userId: string) => void;
  onRevokeRow: (row: GatewayMcpUserCredentialRow) => void;
};

function CredentialsTabBody({
  isLoading,
  credentials,
  error,
  tableData,
  selectedUserIds,
  allSelected,
  someSelected,
  isRevoking,
  onToggleAll,
  onToggleOne,
  onRevokeRow,
}: CredentialsTabBodyProps) {
  if (error !== null && credentials.length === 0) {
    return <Banner variant="error">{error}</Banner>;
  }
  if (!isLoading && credentials.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-1 rounded-lg border px-6 py-12 text-center">
        <p className="text-foreground text-sm font-bold">
          No user credentials stored
        </p>
        <p className="text-muted-foreground text-sm">
          Users who save an API key in Connect will appear here.
        </p>
      </div>
    );
  }
  return (
    <CredentialsTable
      data={tableData}
      selectedUserIds={selectedUserIds}
      allSelected={allSelected}
      someSelected={someSelected}
      isRevoking={isRevoking}
      onToggleAll={onToggleAll}
      onToggleOne={onToggleOne}
      onRevokeRow={onRevokeRow}
    />
  );
}

type CredentialsTableProps = {
  data: AsyncTableData<GatewayMcpUserCredentialRow[]>;
  selectedUserIds: readonly string[];
  allSelected: boolean;
  someSelected: boolean;
  isRevoking: boolean;
  onToggleAll: () => void;
  onToggleOne: (userId: string) => void;
  onRevokeRow: (row: GatewayMcpUserCredentialRow) => void;
};

function CredentialsTable({
  data,
  selectedUserIds,
  allSelected,
  someSelected,
  isRevoking,
  onToggleAll,
  onToggleOne,
  onRevokeRow,
}: CredentialsTableProps) {
  const columns = useMemo(
    () =>
      buildCredentialColumns({
        selectedSet: new Set(selectedUserIds),
        allSelected,
        someSelected,
        isRevoking,
        onToggleAll,
        onToggleOne,
        onRevokeRow,
      }),
    [
      selectedUserIds,
      allSelected,
      someSelected,
      isRevoking,
      onToggleAll,
      onToggleOne,
      onRevokeRow,
    ],
  );

  return (
    <div className="ph-no-capture flex min-h-64 flex-1 flex-col">
      <TableCardContainer height="fill">
        <Table
          tableName="gateway-mcp-user-credentials"
          columns={columns}
          data={data}
          noResultsMessage="No user credentials stored."
        />
      </TableCardContainer>
    </div>
  );
}

function buildCredentialColumns({
  selectedSet,
  allSelected,
  someSelected,
  isRevoking,
  onToggleAll,
  onToggleOne,
  onRevokeRow,
}: {
  selectedSet: ReadonlySet<string>;
  allSelected: boolean;
  someSelected: boolean;
  isRevoking: boolean;
  onToggleAll: () => void;
  onToggleOne: (userId: string) => void;
  onRevokeRow: (row: GatewayMcpUserCredentialRow) => void;
}): ColumnDef<GatewayMcpUserCredentialRow>[] {
  const headerChecked = toHeaderCheckboxState(allSelected, someSelected);

  const selectColumn: ColumnDef<GatewayMcpUserCredentialRow> = {
    id: "select",
    size: 40,
    minSize: 40,
    maxSize: 40,
    enableResizing: false,
    header: () => (
      <Checkbox
        aria-label="Select all user credentials"
        checked={headerChecked}
        onCheckedChange={onToggleAll}
      />
    ),
    cell: ({ row }) => {
      const userId = row.original.userId;
      const label = row.original.user.name ?? row.original.user.email ?? userId;
      const handleChange = () => onToggleOne(userId);
      return (
        <Checkbox
          aria-label={`Select credential for ${label}`}
          checked={selectedSet.has(userId)}
          onCheckedChange={handleChange}
        />
      );
    },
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

  const credentialColumn = createTableColumn<
    GatewayMcpUserCredentialRow,
    string | null
  >({
    accessorFn: (row) => row.displaySecretKey,
    id: "credential",
    header: "Credential",
    size: 220,
    minSize: 140,
    enableResizing: false,
    loadingCell: <div className="bg-skeleton h-4 w-28 rounded-sm" />,
    renderCell: (displaySecretKey) => (
      <span className="ph-no-capture text-muted-foreground font-mono text-xs">
        {`API key ${displaySecretKey ?? "····"}`}
      </span>
    ),
  });

  const addedColumn = createDateTableColumn<GatewayMcpUserCredentialRow>({
    accessorFn: (row) => row.updatedAt,
    id: "added",
    header: "Added",
    size: 160,
    minSize: 120,
    enableResizing: false,
  });

  const revokeColumn = createTableColumn<GatewayMcpUserCredentialRow, string>({
    accessorFn: (row) => row.id,
    id: "revoke",
    header: "",
    size: 100,
    minSize: 90,
    enableResizing: false,
    loadingCell: <div className="bg-skeleton ml-auto h-6 w-14 rounded-sm" />,
    renderCell: (_value, context) => {
      const row = context.row.original;
      const handleClick = () => onRevokeRow(row);
      return (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={isRevoking}
            onClick={handleClick}
            className="text-destructive hover:text-destructive/80 cursor-pointer text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          >
            Revoke
          </button>
        </div>
      );
    },
  });

  return [
    selectColumn,
    userColumn as ColumnDef<GatewayMcpUserCredentialRow>,
    credentialColumn as ColumnDef<GatewayMcpUserCredentialRow>,
    addedColumn as ColumnDef<GatewayMcpUserCredentialRow>,
    revokeColumn as ColumnDef<GatewayMcpUserCredentialRow>,
  ];
}

function toCredentialsTableData(
  isLoading: boolean,
  error: string | null,
  credentials: readonly GatewayMcpUserCredentialRow[],
): AsyncTableData<GatewayMcpUserCredentialRow[]> {
  if (isLoading) return { status: "loading" };
  if (error !== null) return { status: "error", error };
  return { status: "success", data: [...credentials] };
}

function toHeaderCheckboxState(
  allSelected: boolean,
  someSelected: boolean,
): boolean | "indeterminate" {
  if (allSelected) return true;
  if (someSelected) return "indeterminate";
  return false;
}
