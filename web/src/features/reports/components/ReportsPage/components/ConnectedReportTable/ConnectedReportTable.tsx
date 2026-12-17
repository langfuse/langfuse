import { useMemo } from "react";
import { useRouter } from "next/router";
import { Trash2 } from "@langfuse/icons";
import { reportSearch } from "../../../../fns/reportSearch";
import { withReportSearch } from "../../../../fns/withReportSearch";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { createDropdownTableColumn } from "@/src/components/design-system/table/columns/createDropdownTableColumn";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api, type RouterOutputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";
import { ConnectedDeleteReportDialogController } from "../../../ConnectedDeleteReportDialogController/ConnectedDeleteReportDialogController";

type ReportRow = RouterOutputs["reports"]["list"][number];

function ReportTable({
  projectId,
  search,
  data,
  deleteDisabled,
  onDeleteReport,
}: {
  projectId: string;
  search: string;
  data: AsyncTableData<ReportRow[]>;
  deleteDisabled: { reason: string } | undefined;
  onDeleteReport: (report: { id: string; title: string }) => void;
}) {
  const columns = useMemo(
    () => [
      createLinkTableColumn<ReportRow>({
        accessorKey: "title",
        header: "Title",
        sensitive: true,
        getCell: (title, { row }) => ({
          type: "link",
          props: {
            path: withReportSearch(
              `/project/${encodeURIComponent(projectId)}/reports/${encodeURIComponent(row.original.id)}`,
              search,
            ),
            value: title ?? "",
          },
        }),
      }),
      createDateTableColumn<ReportRow>({
        accessorKey: "createdAt",
        header: "Created",
        mode: "relative",
      }),
      createDateTableColumn<ReportRow>({
        accessorKey: "updatedAt",
        header: "Last edited",
        mode: "relative",
      }),
      createDropdownTableColumn<ReportRow, ReportRow["id"]>({
        id: "actions",
        accessorFn: (row) => row.id,
        header: "Actions",
        size: 70,
        menuTitle: "Actions",
        getMenuItems: (_id, { row }) => [
          {
            type: "item",
            id: "delete",
            title: "Delete",
            icon: Trash2,
            variant: "destructive",
            disabled: deleteDisabled,
            onClick: () =>
              onDeleteReport({
                id: row.original.id,
                title: row.original.title,
              }),
          },
        ],
      }),
    ],
    [projectId, search, deleteDisabled, onDeleteReport],
  );

  return (
    <Table
      tableName="reports"
      columns={columns}
      data={data}
      noResultsMessage="No reports yet."
    />
  );
}

export function ConnectedReportTable() {
  const projectId = useProjectIdFromURL() ?? "";
  const { asPath } = useRouter();
  const search = reportSearch(asPath);
  const reports = api.reports.list.useQuery(
    { projectId },
    { enabled: Boolean(projectId), meta: { silentAllErrors: true } },
  );
  const tableData = ((): AsyncTableData<ReportRow[]> => {
    if (reports.status === "pending") return { status: "loading" };
    if (reports.status === "error") {
      return { status: "error", error: reports.error.message };
    }
    if (reports.status === "success") {
      return { status: "success", data: reports.data };
    }
    return assertUnreachable(reports);
  })();

  return (
    <ConnectedDeleteReportDialogController
      projectId={projectId}
      surface="table"
    >
      {({ deleteDisabled, openDeleteDialog }) => (
        <ReportTable
          projectId={projectId}
          search={search}
          data={tableData}
          deleteDisabled={deleteDisabled}
          onDeleteReport={openDeleteDialog}
        />
      )}
    </ConnectedDeleteReportDialogController>
  );
}
