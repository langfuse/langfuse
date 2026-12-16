import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { type CategoricalAggregate } from "@langfuse/shared";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";

const COLLAPSE_CATEGORICAL_SCORES_AFTER = 2;

function formatScoreValueCount({
  value,
  count,
}: CategoricalAggregate["valueCounts"][number]): string {
  return `${value}: ${formatNumber(count, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function ScoreValueBreakdown({
  valueCounts,
}: {
  valueCounts: CategoricalAggregate["valueCounts"];
}) {
  return (
    <div className="ph-no-capture flex max-h-[40vh] w-64 max-w-64 flex-col gap-0.5 overflow-y-auto p-3 text-xs break-normal whitespace-normal">
      {valueCounts.map((entry) => (
        <div key={entry.value} className="flex min-w-0 items-baseline gap-1">
          <span className="truncate" title={entry.value}>
            {entry.value}:
          </span>
          <span className="shrink-0 tabular-nums">
            {formatNumber(entry.count, {
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            })}
          </span>
        </div>
      ))}
    </div>
  );
}

export type CategoricalScoreCellProps = {
  valueCounts: CategoricalAggregate["valueCounts"];
  isCompact: boolean;
};

export function CategoricalScoreCell({
  valueCounts,
  isCompact,
}: CategoricalScoreCellProps) {
  if (isCompact) {
    const compactSummary = valueCounts.map(formatScoreValueCount).join(" · ");

    if (valueCounts.length <= 1) {
      return (
        <div className="ph-no-capture min-w-0">
          <span className="block min-w-0 truncate" title={compactSummary}>
            {compactSummary}
          </span>
        </div>
      );
    }

    return (
      <div className="group min-w-0">
        <HoverCard content={<ScoreValueBreakdown valueCounts={valueCounts} />}>
          {({ getTriggerProps }) => (
            <span
              tabIndex={0}
              title={compactSummary}
              className="ph-no-capture group-hover:text-accent-dark-blue/55 block min-w-0 cursor-pointer truncate"
              {...getTriggerProps()}
            >
              {compactSummary}
            </span>
          )}
        </HoverCard>
      </div>
    );
  }

  if (valueCounts.length > COLLAPSE_CATEGORICAL_SCORES_AFTER) {
    return (
      <div className="group min-w-0">
        <HoverCard content={<ScoreValueBreakdown valueCounts={valueCounts} />}>
          {({ getTriggerProps }) => (
            <div
              tabIndex={0}
              className="ph-no-capture group-hover:text-accent-dark-blue/55 flex min-w-0 cursor-pointer flex-col overflow-hidden"
              {...getTriggerProps()}
            >
              {valueCounts
                .slice(0, COLLAPSE_CATEGORICAL_SCORES_AFTER)
                .map((entry) => {
                  const text = formatScoreValueCount(entry);
                  return (
                    <span key={entry.value} className="truncate" title={text}>
                      {text}
                    </span>
                  );
                })}
            </div>
          )}
        </HoverCard>
      </div>
    );
  }

  return (
    <div className="ph-no-capture flex min-w-0 flex-col">
      {valueCounts.map((entry) => {
        const text = formatScoreValueCount(entry);
        return (
          <span key={entry.value} className="truncate" title={text}>
            {text}
          </span>
        );
      })}
    </div>
  );
}
