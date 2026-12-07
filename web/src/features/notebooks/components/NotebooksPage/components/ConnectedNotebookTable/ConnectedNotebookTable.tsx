import { useMemo } from "react";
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

type NotebookRow = RouterOutputs["notebooks"]["list"][number];

export function ConnectedNotebookTable() {
  const projectId = useProjectIdFromURL() ?? "";
  const notebooks = api.notebooks.list.useQuery(
    { projectId },
    { enabled: Boolean(projectId), meta: { silentAllErrors: true } },
  );
  const columns = useMemo(
    () => [
      createLinkTableColumn<NotebookRow>({
        accessorKey: "title",
        header: "Title",
        sensitive: true,
        getCell: (title, { row }) => ({
          type: "link",
          props: {
            path: `/project/${encodeURIComponent(projectId)}/notebooks/${encodeURIComponent(row.original.id)}`,
            value: title ?? "",
          },
        }),
      }),
      createBadgeTableColumn<NotebookRow>({
        id: "status",
        header: "Status",
        accessorFn: ({ revisions: [latest] }) => {
          if (!latest) return undefined;
          return latest.publishedAt ? "Published" : "Draft";
        },
      }),
      createDateTableColumn<NotebookRow>({
        accessorKey: "createdAt",
        header: "Created",
        mode: "relative",
      }),
      createDateTableColumn<NotebookRow>({
        accessorKey: "updatedAt",
        header: "Last edited",
        mode: "relative",
      }),
    ],
    [projectId],
  );
  const tableData = ((): AsyncTableData<NotebookRow[]> => {
    if (notebooks.status === "pending") return { status: "loading" };
    if (notebooks.status === "error") {
      return { status: "error", error: notebooks.error.message };
    }
    if (notebooks.status === "success") {
      return { status: "success", data: notebooks.data };
    }
    return assertUnreachable(notebooks);
  })();

  return (
    <Table
      tableName="notebooks"
      columns={columns}
      data={tableData}
      noResultsMessage="No notebooks yet."
    />
  );
}
