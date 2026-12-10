import { type CellContext, type RowData } from "@tanstack/react-table";

import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";
import {
  createTableColumn,
  type TableColumnOptions,
} from "@/src/components/design-system/table/columns/utils/createTableColumn";

export function createCopyableIdTableColumn<TData extends RowData>({
  copyLabel = "Copy ID",
  emptyValue,
  getCopyValue,
  ...options
}: TableColumnOptions<TData, string> & {
  /** Tooltip text shown before copying. Defaults to `"Copy ID"`. */
  copyLabel?: string;
  /**
   * A word to show instead of the shared empty treatment, e.g. "Unknown".
   * An empty string keeps the cell deliberately blank.
   */
  emptyValue?: string;
  /**
   * Derives the clipboard value when it differs from the displayed identifier
   * (for example, a namespaced slug). Defaults to the displayed value.
   */
  getCopyValue?: (
    value: string,
    context: CellContext<TData, string | null | undefined>,
  ) => string;
}) {
  return createTableColumn<TData, string>({
    ...options,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (value, context) => {
      if (!value) {
        if (emptyValue === "") return null;
        if (emptyValue) {
          return (
            <span className="block w-full truncate" title={emptyValue}>
              {emptyValue}
            </span>
          );
        }
        return <EmptyValue />;
      }

      const copyValue = getCopyValue ? getCopyValue(value, context) : value;
      return (
        <CopyableIdCell
          value={value}
          copyValue={copyValue}
          copyLabel={copyLabel}
        />
      );
    },
  });
}

function CopyableIdCell({
  value,
  copyValue,
  copyLabel,
}: {
  value: string;
  copyValue: string;
  copyLabel: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className="min-w-0 truncate font-mono text-xs" title={value}>
        {value}
      </span>
      <span className="inline-flex shrink-0">
        <CopyIconButton value={copyValue} tooltipLabel={copyLabel} />
      </span>
    </div>
  );
}
