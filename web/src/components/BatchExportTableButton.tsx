import {
  type BatchExportTableName,
  BatchTableNames,
  type OrderByState,
} from "@langfuse/shared";
import React from "react";

import { BatchExportButton } from "@/src/features/batch-exports/components/BatchExportButton/BatchExportButton";
import { useBatchExportAction } from "@/src/features/batch-exports/hooks/useBatchExportAction";

export type BatchExportTableButtonProps = {
  projectId: string;
  tableName: BatchExportTableName;
  orderByState: OrderByState;
  filterState: any;
  searchQuery?: any;
  searchType?: any;
  disabledReason?: string;
};

// Scores, DatasetRunItems, and DatasetItems honor all filters and need no note.
const TABLE_EXPORT_WARNINGS: Partial<Record<BatchExportTableName, string>> = {
  [BatchTableNames.Traces]:
    "Note: Filters on observation-level columns (Level, Tokens, Cost, Latency) and Comments are not included in trace exports. You may receive more data than expected.",
  [BatchTableNames.Observations]:
    "Note: Filters on trace-level columns (Trace Name, Trace Tags, User ID, Trace Environment) and Comments are not included in observation exports. You may receive more data than expected.",
  [BatchTableNames.Events]:
    "Note: Filters on Comments are not included in event exports. You may receive more data than expected.",
  [BatchTableNames.Sessions]:
    "Note: Filters on Comments are not included in session exports. You may receive more data than expected.",
  [BatchTableNames.AuditLogs]:
    "Note: Filters are not applied to audit log exports. All audit logs for this project will be exported.",
};

export const BatchExportTableButton: React.FC<BatchExportTableButtonProps> = ({
  projectId,
  tableName,
  orderByState,
  filterState,
  searchQuery,
  searchType,
  disabledReason: propDisabledReason,
}) => {
  const {
    disabledReason,
    rowLimitsPending,
    rowLimitOptions,
    selectedRowLimit,
    onSelectRowLimit,
    feedback,
    onExport,
    onDismissFeedback,
    onPauseReset,
    onResumeReset,
  } = useBatchExportAction({
    projectId,
    tableName,
    orderByState,
    filterState,
    searchQuery,
    searchType,
    disabledReason: propDisabledReason,
  });

  return (
    <div className="hidden md:inline-flex">
      <BatchExportButton
        feedback={feedback}
        disabledReason={disabledReason}
        warningMessage={TABLE_EXPORT_WARNINGS[tableName]}
        isRowLimitsPending={rowLimitsPending}
        rowLimitOptions={rowLimitOptions}
        selectedRowLimit={selectedRowLimit}
        onSelectRowLimit={onSelectRowLimit}
        onExport={onExport}
        onDismissFeedback={onDismissFeedback}
        onPauseReset={onPauseReset}
        onResumeReset={onResumeReset}
      />
    </div>
  );
};
