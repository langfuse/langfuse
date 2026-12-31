import { assertUnreachable } from "@/src/utils/types";
import { type ReportOverviewItem } from "../components/ReportCardGrid/ReportCardGrid";

export type ReportSortColumn = "updatedAt" | "createdAt" | "title";

export type ReportSortOrder = {
  column: ReportSortColumn;
  order: "ASC" | "DESC";
};

function compareReportPair(
  left: ReportOverviewItem,
  right: ReportOverviewItem,
  column: ReportSortColumn,
): number {
  if (column === "updatedAt") {
    return left.updatedAt.getTime() - right.updatedAt.getTime();
  }
  if (column === "createdAt") {
    return left.createdAt.getTime() - right.createdAt.getTime();
  }
  if (column === "title") {
    return left.title.localeCompare(right.title, undefined, {
      sensitivity: "base",
      numeric: true,
    });
  }
  return assertUnreachable(column);
}

export function sortReports(
  reports: readonly ReportOverviewItem[],
  orderBy: ReportSortOrder,
): ReportOverviewItem[] {
  const direction = orderBy.order === "ASC" ? 1 : -1;
  return [...reports].sort((left, right) => {
    const primary = compareReportPair(left, right, orderBy.column) * direction;
    if (primary !== 0) {
      return primary;
    }
    const updatedTiebreak =
      right.updatedAt.getTime() - left.updatedAt.getTime();
    if (updatedTiebreak !== 0) {
      return updatedTiebreak;
    }
    return left.id.localeCompare(right.id);
  });
}
