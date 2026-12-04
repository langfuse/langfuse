/* eslint-disable no-nested-ternary */
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/src/components/ui/card";
import { useScoreAnalytics } from "../ScoreAnalyticsProvider";
import { Heatmap } from "../charts/Heatmap";
import { HeatmapLegend } from "../charts/HeatmapLegend";
import { HeatmapSkeleton } from "../charts/HeatmapSkeleton";
import { getHeatmapCellColor } from "@/src/features/score-analytics/lib/color-scales";
import { type HeatmapCell } from "@/src/features/score-analytics/lib/heatmap-utils";
import { useCallback } from "react";
import { SamplingDetailsHoverCard } from "../SamplingDetailsHoverCard";
import { type ScoreDataTypeType } from "@langfuse/shared";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

interface HeatmapTooltipContentProps {
  cell: HeatmapCell;
  dataType: ScoreDataTypeType;
  score1: { name: string; source: string };
  score2: { name: string; source: string } | undefined;
  score1Color: string;
  score2Color: string;
  totalMatchedPairs: number;
}

/**
 * HeatmapTooltipContent - Renders tooltip content for heatmap cells
 *
 * Displays different information based on data type:
 * - Numeric: Shows bin ranges and value distributions
 * - Categorical: Shows category pairs and agreement metrics
 */
function HeatmapTooltipContent({
  cell,
  dataType,
  score1,
  score2,
  score1Color,
  score2Color,
  totalMatchedPairs,
}: HeatmapTooltipContentProps) {
  const percentage = (cell.metadata?.percentage as number) ?? 0;

  return (
    <div className="space-y-2">
      {/* Header Section */}
      <div className="border-border border-b pb-2">
        <p className="text-muted-foreground text-sm font-bold">
          {dataType === "NUMERIC"
            ? `Bin ${cell.row}×${cell.col}`
            : `${cell.metadata?.rowCategory as string} → ${cell.metadata?.colCategory as string}`}
        </p>
      </div>

      {/* Primary Metrics Section */}
      <div className="space-y-1">
        <p className="text-foreground text-base font-bold">
          {cell.value.toLocaleString()} observations
        </p>
        <p className="text-muted-foreground text-xs">
          {percentage.toFixed(1)}% of {totalMatchedPairs.toLocaleString()}{" "}
          matched pairs
        </p>
      </div>

      {/* Secondary Info Section */}
      <div className="border-border space-y-1 border-t pt-2">
        {dataType === "NUMERIC" ? (
          <>
            <div className="flex items-center gap-2">
              <div
                className="h-3 w-3 shrink-0 rounded-sm"
                style={{ backgroundColor: score1Color }}
              />
              <span className="text-muted-foreground flex-1 text-xs">
                {score1.name} ({score1.source})
              </span>
              <span className="text-muted-foreground text-xs">
                {(cell.metadata?.yRange as [number, number])?.[0]?.toFixed(2)} -{" "}
                {(cell.metadata?.yRange as [number, number])?.[1]?.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div
                className="h-3 w-3 shrink-0 rounded-sm"
                style={{ backgroundColor: score2Color }}
              />
              <span className="text-muted-foreground flex-1 text-xs">
                {score2?.name} ({score2?.source})
              </span>
              <span className="text-muted-foreground text-xs">
                {(cell.metadata?.xRange as [number, number])?.[0]?.toFixed(2)} -{" "}
                {(cell.metadata?.xRange as [number, number])?.[1]?.toFixed(2)}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <div
                className="h-3 w-3 shrink-0 rounded-sm"
                style={{ backgroundColor: score1Color }}
              />
              <span className="text-muted-foreground text-xs">
                {score1.name} ({score1.source})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <div
                className="h-3 w-3 shrink-0 rounded-sm"
                style={{ backgroundColor: score2Color }}
              />
              <span className="text-muted-foreground text-xs">
                {score2?.name} ({score2?.source})
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * HeatmapCard - Smart card component for displaying score comparison heatmaps
 *
 * Consumes ScoreAnalyticsProvider context and displays:
 * - Numeric scores: 10x10 bin heatmap showing correlation patterns
 * - Categorical/Boolean: Confusion matrix showing agreement
 * - Placeholder in single-score mode
 *
 * Handles:
 * - Loading states
 * - Empty states
 * - Single vs two-score modes (only shows in two-score mode)
 * - Numeric vs categorical data types
 */
export function HeatmapCard() {
  const { data, isLoading, params, getColorForScore } = useScoreAnalytics();

  // Compute max value for color scaling (must be before early returns)
  const maxValue =
    data?.heatmap && data.heatmap.cells && data.heatmap.cells.length > 0
      ? "maxValue" in data.heatmap && typeof data.heatmap.maxValue === "number"
        ? data.heatmap.maxValue
        : Math.max(...data.heatmap.cells.map((c: HeatmapCell) => c.value))
      : 0;

  // Create color function using score1's color (must be before early returns)
  const getColor = useCallback(
    (cell: HeatmapCell) => {
      return getHeatmapCellColor(1, cell.value, 0, maxValue);
    },
    [maxValue],
  );

  // Loading state
  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Score Comparison</CardTitle>
          <CardDescription>Loading heatmap...</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col items-center justify-center pl-1">
          <Spinner size="xl" variant="muted" />
        </CardContent>
      </Card>
    );
  }

  // No data state
  if (!data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Score Comparison</CardTitle>
          <CardDescription>No data available</CardDescription>
        </CardHeader>
        <CardContent className="text-muted-foreground flex flex-1 flex-col items-center justify-center pl-0 text-sm">
          Select a score to view comparison
        </CardContent>
      </Card>
    );
  }

  const { heatmap, metadata, statistics } = data;
  const { mode, dataType } = metadata;
  const { score1, score2 } = params;

  // Get total matched pairs for tooltip context
  const totalMatchedPairs = statistics.comparison?.matchedCount ?? 0;

  const title =
    dataType === "NUMERIC" ? "Score Comparison Heatmap" : "Confusion Matrix";

  const description = (() => {
    if (mode === "single") {
      if (dataType === "NUMERIC") {
        return "Distribution of matched score pairs showing correlation patterns";
      }
      return "Agreement matrix between categorical scores";
    }
    if (dataType === "NUMERIC") {
      return `${totalMatchedPairs.toLocaleString()} matched pairs showing correlation patterns`;
    }
    return `${totalMatchedPairs.toLocaleString()} matched pairs showing agreement`;
  })();

  // Single score mode - show placeholder
  if (mode === "single") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col items-center gap-4 pl-0">
          <HeatmapSkeleton
            rows={10}
            cols={10}
            cellHeight={Math.floor(200 / 10)}
            showLabels={true}
            showAxisLabels={true}
          />
          <p className="text-muted-foreground text-center text-sm">
            Select a second score to view comparison heatmap
          </p>
        </CardContent>
      </Card>
    );
  }

  // Two score mode - show heatmap or empty state
  const hasData = heatmap && heatmap.cells.length > 0;

  // Calculate dynamic cell height based on available space
  // Magic number 230px represents approximate available height for grid
  // (card height minus header, labels, legend, gaps)
  const numRows = (() => {
    if (dataType === "NUMERIC") {
      return 10;
    }
    if (heatmap && "rows" in heatmap) {
      return heatmap.rows;
    }
    return 10;
  })();
  const calculatedCellHeight = Math.floor(200 / numRows);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between">
            <div className="flex-1">
              <CardTitle className="flex items-center gap-2">
                {title}
                {data.samplingMetadata.isSampled && (
                  <SamplingDetailsHoverCard
                    samplingMetadata={data.samplingMetadata}
                    showLabel
                  />
                )}
              </CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
            {hasData && (
              <HeatmapLegend
                min={0}
                max={maxValue}
                scoreNumber={1}
                orientation="horizontal"
                steps={5}
              />
            )}
          </div>
          {/* Placeholder to align with tabs in other cards */}
          <div className="h-10" />
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col items-center gap-4 pl-0">
        {hasData ? (
          <Heatmap
            height="100%"
            cellHeight={calculatedCellHeight}
            data={heatmap.cells}
            rows={
              dataType === "NUMERIC"
                ? 10
                : "rows" in heatmap
                  ? (heatmap.rows as number)
                  : 0
            }
            cols={
              dataType === "NUMERIC"
                ? 10
                : "cols" in heatmap
                  ? (heatmap.cols as number)
                  : 0
            }
            rowLabels={heatmap.rowLabels}
            colLabels={heatmap.colLabels}
            xAxisLabel={`${score2?.name} (${score2?.source})`}
            yAxisLabel={`${score1.name} (${score1.source})`}
            getColor={getColor}
            showValues={false}
            renderTooltip={(cell) => (
              <HeatmapTooltipContent
                cell={cell}
                dataType={dataType}
                score1={score1}
                score2={score2}
                score1Color={getColorForScore(1)}
                score2Color={getColorForScore(2)}
                totalMatchedPairs={totalMatchedPairs}
              />
            )}
          />
        ) : (
          <>
            <HeatmapSkeleton
              rows={numRows}
              cols={
                dataType === "NUMERIC"
                  ? 10
                  : heatmap && "cols" in heatmap
                    ? (heatmap.cols as number)
                    : 10
              }
              cellHeight={calculatedCellHeight}
              showLabels={true}
              showAxisLabels={true}
            />
            {totalMatchedPairs === 0 && score2 && (
              <p className="text-muted-foreground text-center text-sm">
                No {score1.name} and {score2.name} scores share the same trace,
                observation, or session yet. Score the same items with both to
                compare them.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
