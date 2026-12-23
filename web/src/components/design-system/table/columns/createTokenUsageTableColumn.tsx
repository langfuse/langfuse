import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { type CellContext, type RowData } from "@tanstack/react-table";
import { InfoIcon } from "@langfuse/icons";

// eslint-disable-next-line boundaries/dependencies -- Existing token usage breakdown.
import { BreakdownTooltip } from "@/src/features/traces/components/BreakdownTooltip";
import { formatTokenCounts } from "@/src/fns/formatting/formatTokenCounts.pure";
import {
  createTableColumn,
  type TableColumnOptions,
} from "./utils/createTableColumn";

const tokenUsageLoadingCell = <SkeletonText length={10} />;

type TokenUsageDetails = Record<string, number | undefined>;

type TokenUsageCounts = {
  inputUsage: number;
  outputUsage: number;
  totalUsage: number;
};

export type TokenUsageTableColumnCell =
  | { type: "loading" }
  | ({ type: "usage" } & TokenUsageCounts &
      (
        | {
            details: TokenUsageDetails | TokenUsageDetails[];
            pricingTierName?: string;
          }
        | {
            details?: undefined;
            pricingTierName?: undefined;
          }
      ));

export function createTokenUsageTableColumn<
  TData extends RowData,
  TValue = unknown,
>({
  getCell,
  ...options
}: TableColumnOptions<TData, TValue> & {
  getCell: (
    value: TValue | null | undefined,
    context: CellContext<TData, TValue | null | undefined>,
  ) => TokenUsageTableColumnCell | undefined;
}) {
  return createTableColumn<TData, TValue>({
    ...options,
    loadingCell: tokenUsageLoadingCell,
    renderCell: (value, context) => {
      const cell = getCell(value, context);
      if (!cell) return null;
      if (cell.type === "loading") return tokenUsageLoadingCell;

      const content = formatTokenCounts(
        cell.inputUsage,
        cell.outputUsage,
        cell.totalUsage,
      );

      if (!cell.details) return content ? <span>{content}</span> : null;

      return (
        <BreakdownTooltip
          details={cell.details}
          pricingTierName={cell.pricingTierName}
        >
          <div className="flex items-center gap-1">
            {content}
            <InfoIcon size="sm" />
          </div>
        </BreakdownTooltip>
      );
    },
  });
}
