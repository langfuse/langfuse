import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText.pure";
import { type CellContext, type RowData } from "@tanstack/react-table";
import { formatDistanceToNow } from "date-fns";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn.pure";

export function createDateTableColumn<TData extends RowData>({
  getValue,
  mode = "absolute",
  emptyValue,
  getPrefix,
  ...options
}: TableColumnOptions<TData, Date> & {
  getValue?: (
    value: Date | null | undefined,
    context: CellContext<TData, Date | null | undefined>,
  ) => Date | { type: "loading" } | undefined;
  mode?: "absolute" | "relative";
  emptyValue?: string;
  getPrefix?: (value: Date) => string | null;
}) {
  return createTableColumn<TData, Date>({
    ...options,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (value, context) => {
      const resolvedValue = getValue ? getValue(value, context) : value;

      if (resolvedValue === null || resolvedValue === undefined) {
        return emptyValue ? (
          <span className="text-muted-foreground">{emptyValue}</span>
        ) : null;
      }

      if (!(resolvedValue instanceof Date)) {
        return <SkeletonText length={16} />;
      }

      const preparedDate = buildLocalIsoDatePresentation({
        date: resolvedValue,
      });

      return preparedDate ? (
        <span className="block w-full truncate" title={preparedDate.title}>
          {getPrefix?.(resolvedValue)}
          {mode === "relative"
            ? formatDistanceToNow(resolvedValue, { addSuffix: true })
            : preparedDate.display}
        </span>
      ) : null;
    },
  });
}
