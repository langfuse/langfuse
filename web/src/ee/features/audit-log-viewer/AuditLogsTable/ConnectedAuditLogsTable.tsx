import { useMemo } from "react";
import { Download } from "@langfuse/icons";
import { NumberParam, useQueryParams, withDefault } from "use-query-params";
import {
  BatchExportTableName,
  exportOptions,
  type BatchExportFileFormat,
} from "@langfuse/shared";

import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { type TableCardToolbarAction } from "@/src/components/TableCard/TableCard";
import { useRowHeightLocalStorage } from "@/src/components/table/data-table-row-height-switch";
import {
  classifyOrgAuditLogDownloadError,
  downloadOrgAuditLogs,
} from "@/src/ee/features/audit-log-viewer/AuditLogsTable/downloadOrgAuditLogs";
import { useBatchExportDisabledReason } from "@/src/features/batch-exports/useBatchExportDisabledReason";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";
import { api } from "@/src/utils/api";
import { safeExtract } from "@/src/utils/map-utils";
import { AuditLogsTable, type AuditLogRow } from "./AuditLogsTable";

const usePaginationState = () =>
  useQueryParams({
    pageIndex: withDefault(NumberParam, 0),
    pageSize: withDefault(NumberParam, 50),
  });

function exportAction(props: {
  disabledReason?: string;
  description: string;
  loading: boolean;
  onExport: (format: BatchExportFileFormat) => unknown;
}): TableCardToolbarAction {
  const formats = props.disabledReason ? [] : Object.keys(exportOptions);
  return {
    id: "export",
    label: "Export",
    icon: <Download size="base" />,
    variant: "outline",
    loading: props.loading,
    dropdown: {
      title: "Export",
      description: props.disabledReason ? undefined : props.description,
      emptyText: props.disabledReason,
      disabled: props.loading,
      items: (formats as BatchExportFileFormat[]).map((format) => ({
        type: "item" as const,
        id: `export-${format}`,
        title: `as ${exportOptions[format].label}`,
        onClick: () => props.onExport(format),
      })),
    },
  };
}

function ConnectedTable(props: {
  tableId: string;
  auditLogs: {
    data: { data: AuditLogRow[]; totalCount: number } | undefined;
    error: { message: string } | null;
    isError: boolean;
    isPending: boolean;
  };
  paginationState: ReturnType<typeof usePaginationState>;
  toolbarActions: TableCardToolbarAction[] | undefined;
}) {
  const { auditLogs } = props;
  const [paginationState, setPaginationState] = props.paginationState;
  const [rowHeight, setRowHeight] = useRowHeightLocalStorage(
    props.tableId,
    "s",
  );

  const data = useMemo<AsyncTableData<AuditLogRow[]>>(() => {
    if (auditLogs.isPending) return { status: "loading" };
    if (auditLogs.isError) {
      return {
        status: "error",
        error: auditLogs.error?.message ?? "Failed to load audit logs",
      };
    }
    return {
      status: "success",
      data: safeExtract(auditLogs.data, "data", []),
    };
  }, [auditLogs.data, auditLogs.error, auditLogs.isError, auditLogs.isPending]);

  return (
    <AuditLogsTable
      tableName={props.tableId}
      data={data}
      rowHeight={rowHeight}
      onRowHeightChange={setRowHeight}
      toolbarActions={props.toolbarActions}
      pagination={{
        mode: "offset",
        totalCount: auditLogs.data?.totalCount ?? 0,
        onChange: setPaginationState,
        state: paginationState,
      }}
    />
  );
}

/** A project's audit log, exported through a batch export. */
function ProjectAuditLogsTable({ projectId }: { projectId: string }) {
  const disabledReason = useBatchExportDisabledReason();
  const hasBatchExportAccess = useHasProjectAccess({
    projectId,
    scope: "batchExports:create",
  });
  const paginationState = usePaginationState();
  const [{ pageIndex, pageSize }] = paginationState;
  const auditLogs = api.auditLogs.all.useQuery({
    projectId,
    page: pageIndex,
    limit: pageSize,
  });
  const createExport = api.batchExport.create.useMutation({
    onSuccess: (_data, variables) => {
      // oxlint-disable-next-line typescript/no-deprecated -- Queued off-screen export with destination link.
      showSuccessToast({
        operation: "audit_log.export",
        title: "Export queued",
        description: "You will receive an email when the export is ready.",
        duration: 10000,
        link: {
          href: `/project/${variables.projectId}/settings/exports`,
          text: "View exports",
        },
      });
    },
  });

  const toolbarActions = hasBatchExportAccess
    ? [
        exportAction({
          disabledReason,
          description:
            "Note: Filters are not applied to audit log exports. All audit logs for this project will be exported.",
          loading: createExport.isPending,
          onExport: (format) =>
            createExport.mutate({
              projectId,
              name: `${new Date().toISOString()} - ${BatchExportTableName.AuditLogs} as ${format}`,
              format,
              query: {
                tableName: BatchExportTableName.AuditLogs,
                filter: [],
                orderBy: { column: "createdAt", order: "DESC" },
              },
            }),
        }),
      ]
    : undefined;

  return (
    <ConnectedTable
      tableId="auditLogs"
      auditLogs={auditLogs}
      paginationState={paginationState}
      toolbarActions={toolbarActions}
    />
  );
}

/**
 * The organization-level audit log, downloaded directly. Reading it already
 * requires `orgAuditLogs:read`, which also covers the download.
 */
function OrgAuditLogsTable({ orgId }: { orgId: string }) {
  const paginationState = usePaginationState();
  const [{ pageIndex, pageSize }] = paginationState;
  const auditLogs = api.auditLogs.allByOrg.useQuery({
    orgId,
    page: pageIndex,
    limit: pageSize,
  });
  const [download, isDownloading] = useWatchedPromiseCallback(
    async (format: BatchExportFileFormat) => {
      try {
        await downloadOrgAuditLogs({ orgId, format });
      } catch (error) {
        showToast({
          type: "ERROR",
          title:
            error instanceof Error
              ? error.message
              : "Failed to download audit logs",
          analytics: {
            operation: "audit_log.export",
            ...classifyOrgAuditLogDownloadError(error),
          },
        });
      }
    },
    [orgId],
  );

  return (
    <ConnectedTable
      tableId="orgAuditLogs"
      auditLogs={auditLogs}
      paginationState={paginationState}
      toolbarActions={[
        exportAction({
          description:
            "Downloads the organization-level events shown in this table. Project audit logs are exported from each project's settings.",
          loading: isDownloading,
          onExport: download,
        }),
      ]}
    />
  );
}

export const ConnectedAuditLogsTable = {
  Project: ProjectAuditLogsTable,
  Organization: OrgAuditLogsTable,
};
