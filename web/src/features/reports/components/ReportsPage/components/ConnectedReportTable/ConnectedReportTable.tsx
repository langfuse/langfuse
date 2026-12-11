import { useMemo } from "react";
import { useRouter } from "next/router";
import { reportSearch, withReportSearch } from "../../../../fns/reportSearch";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api, type RouterOutputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";

type ReportRow = RouterOutputs["reports"]["list"][number];

export function ConnectedReportTable() {
  const projectId = useProjectIdFromURL() ?? "";
  const { asPath } = useRouter();
  const search = reportSearch(asPath);
  const reports = api.reports.list.useQuery(
    { projectId },
    { enabled: Boolean(projectId), meta: { silentAllErrors: true } },
  );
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
      createBadgeTableColumn<ReportRow>({
        id: "status",
        header: "Status",
        accessorFn: ({ revisions: [latest] }) => {
          if (!latest) return undefined;
          return latest.publishedAt ? "Published" : "Draft";
        },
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
    ],
    [projectId, search],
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
    <Table
      tableName="reports"
      columns={columns}
      data={tableData}
      noResultsMessage="No reports yet."
    />
  );
}
