import { type OrderByState } from "@langfuse/shared";
import { type ReportSortColumn, type ReportSortOrder } from "./sortReports";

const REPORT_SORT_COLUMNS: readonly ReportSortColumn[] = [
  "updatedAt",
  "createdAt",
  "title",
];

function isReportSortColumn(value: string): value is ReportSortColumn {
  return (REPORT_SORT_COLUMNS as readonly string[]).includes(value);
}

export function normalizeReportOrderBy(
  orderBy: OrderByState | ReportSortOrder | null | undefined,
): ReportSortOrder {
  if (!orderBy || !isReportSortColumn(orderBy.column)) {
    return { column: "updatedAt", order: "DESC" };
  }
  return {
    column: orderBy.column,
    order: orderBy.order === "ASC" ? "ASC" : "DESC",
  };
}
