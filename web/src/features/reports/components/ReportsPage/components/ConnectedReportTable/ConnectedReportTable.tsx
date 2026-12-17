import { useMemo } from "react";
import { useRouter } from "next/router";
import { Lock, Users } from "@langfuse/icons";
import { type ReportVisibility } from "@langfuse/shared";
import { reportSearch } from "../../../../fns/reportSearch";
import { withReportSearch } from "../../../../fns/withReportSearch";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createActorTableColumn } from "@/src/components/design-system/table/columns/createActorTableColumn";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api, type RouterOutputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";

type ReportRow = RouterOutputs["reports"]["list"][number];

const visibilityColumnBadges = {
  PRIVATE: { value: "Private", variant: "secondary", icon: Lock },
  PROJECT: { value: "Project", variant: "default", icon: Users },
} as const satisfies Record<
  ReportVisibility,
  { value: string; variant: "default" | "secondary"; icon: typeof Lock }
>;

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
        accessorKey: "visibility",
        header: "Visibility",
        range: "neutral",
        getBadge: (_value, { row }) =>
          visibilityColumnBadges[row.original.visibility],
      }),
      createActorTableColumn<ReportRow>({
        id: "owner",
        header: "Owner",
        variant: "avatar",
        emptyValue: "Deleted user",
        accessorFn: (row) =>
          row.owner ? { type: "USER", body: row.owner } : null,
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
