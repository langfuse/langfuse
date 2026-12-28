/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable @repo/no-style-props */
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { Card } from "@/src/components/design-system/Card/Card";
import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";
import { VisualizationFrame } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import type { PresetSelectionActions } from "../home-preset-registry";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { DataCardActionBar } from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";
import { type FilterState, type ScoreDataTypeType } from "@langfuse/shared";
import { type DashboardDateRangeAggregationOption } from "@/src/utils/date-range-utils";
import {
  convertScoreColumnsToAnalyticsData,
  getScoreDataTypeIcon,
} from "@/src/features/scores/lib/scoreColumns";
import {
  isBooleanDataType,
  isCategoricalDataType,
  isNumericDataType,
} from "@/src/features/scores/lib/helpers";
import React, { type Ref, useMemo } from "react";
import { Separator } from "@/src/components/ui/separator";
import { NumericScoreTimeSeriesCard } from "@/src/features/dashboard/components/score-analytics/NumericScoreTimeSeriesCard";
import { CategoricalScoreCard } from "@/src/features/dashboard/components/score-analytics/CategoricalScoreCard";
import { NumericScoreHistogramCard } from "@/src/features/dashboard/components/score-analytics/NumericScoreHistogramCard";
import useLocalStorage from "@/src/components/useLocalStorage";
import { type ViewVersion } from "@langfuse/shared/query";
import { formatDashboardQueryError } from "@/src/features/dashboard/lib/formatDashboardError";

export function ScoreAnalytics(props: {
  actions?: DataCardActions;
  actionsForSelection?: PresetSelectionActions;
  className?: string;
  contentRef?: Ref<HTMLDivElement>;
  agg: DashboardDateRangeAggregationOption;
  globalFilterState: FilterState;
  fromTimestamp: Date;
  toTimestamp: Date;
  projectId: string;
  isLoading?: boolean;
  metricsVersion: ViewVersion;
  schedulerId?: string;
  /** Shared hover-sync group so the per-score line charts join the dashboard crosshair. */
  syncId?: string;
  sync?: {
    activeKey: string | undefined;
    onActiveKeyChange: (key: string | undefined) => void;
  };
}) {
  // Stale score selections in localStorage are ignored as we only show scores that exist in scoreAnalyticsOptions
  const [selectedDashboardScoreKeys, setSelectedDashboardScoreKeys] =
    useLocalStorage<string[]>(
      `selectedDashboardScoreKeys-${props.projectId}`,
      [],
    );

  const scoreKeysAndProps = api.scores.getScoreColumns.useQuery(
    {
      projectId: props.projectId,
      fromTimestamp: props.fromTimestamp,
      toTimestamp: props.toTimestamp,
    },
    {
      enabled: !props.isLoading,
      meta: { silentAllErrors: true },
    },
  );

  const { scoreAnalyticsOptions, scoreKeyToData } = useMemo(
    () =>
      convertScoreColumnsToAnalyticsData(scoreKeysAndProps.data?.scoreColumns),
    [scoreKeysAndProps.data],
  );

  const scoreAnalyticsValues = scoreAnalyticsOptions?.filter((option) =>
    selectedDashboardScoreKeys.includes(option.key),
  );

  const scoreSelectorOptions = useMemo(() => {
    const scoreNameCounts = new Map<string, number>();
    scoreKeyToData.forEach(({ name }) => {
      scoreNameCounts.set(name, (scoreNameCounts.get(name) ?? 0) + 1);
    });

    return scoreAnalyticsOptions.map(({ key }) => {
      const scoreData = scoreKeyToData.get(key);
      if (!scoreData) return { value: key, label: key };

      // Scores with the same name can differ by type or source, so only disambiguate duplicates to keep unique labels concise.
      const hasDuplicateName = (scoreNameCounts.get(scoreData.name) ?? 0) > 1;
      if (!hasDuplicateName) return { value: key, label: scoreData.name };

      const suffix = [
        getScoreDataTypeIcon(scoreData.dataType),
        scoreData.source.toLowerCase(),
      ]
        .filter(Boolean)
        .join(" · ");

      return {
        value: key,
        label: `${scoreData.name} (${suffix})`,
      };
    });
  }, [scoreAnalyticsOptions, scoreKeyToData]);

  const actions =
    props.actionsForSelection?.({
      scores: scoreAnalyticsValues.flatMap(({ key }) => {
        const score = scoreKeyToData.get(key);
        return score
          ? [
              {
                name: score.name,
                source: score.source,
                dataType: score.dataType,
              },
            ]
          : [];
      }),
    }) ?? props.actions;
  return (
    <div className={props.className}>
      <Card layout="fill">
        <div
          ref={props.contentRef}
          className="flex shrink-0 flex-col gap-4 p-4"
        >
          <div
            data-card-drag-handle={actions?.draggable ? "" : undefined}
            className={cn(
              "flex flex-col",
              actions?.draggable && "lg:cursor-grab lg:active:cursor-grabbing",
            )}
          >
            <div className="flex min-h-5 min-w-0 items-center justify-between gap-3">
              <h3
                className="truncate text-base leading-5 font-bold tracking-tight"
                title="Scores analytics"
              >
                Scores analytics
              </h3>
              {actions && (
                <DataCardActionBar
                  actions={actions}
                  noCapture={actions.noCapture}
                />
              )}
            </div>
            <p className="text-muted-foreground text-sm">
              Aggregate scores and averages over time
            </p>
          </div>
          {!props.isLoading &&
            !scoreKeysAndProps.isPending &&
            Boolean(scoreSelectorOptions.length) && (
              <div className="w-full max-w-80">
                <MultiSelectTagInput
                  aria-label="Scores"
                  value={scoreAnalyticsValues.map(({ key }) => key)}
                  options={scoreSelectorOptions}
                  onValueChange={setSelectedDashboardScoreKeys}
                  placeholder="Select scores"
                  searchPlaceholder="Search scores..."
                  emptyMessage="No scores found."
                />
              </div>
            )}
          {(props.isLoading || scoreKeysAndProps.isPending) && (
            <VisualizationFrame
              content={{ type: "loading", progress: { type: "spinner" } }}
            />
          )}
          {!props.isLoading &&
            !scoreKeysAndProps.isPending &&
            scoreKeysAndProps.isError &&
            !scoreKeysAndProps.data && (
              <VisualizationFrame
                content={{
                  type: "error",
                  title: "Couldn't load score analytics",
                  message: formatDashboardQueryError(scoreKeysAndProps.error),
                  onRetry: () => {
                    scoreKeysAndProps.refetch();
                  },
                }}
              />
            )}
          {!props.isLoading &&
            !scoreKeysAndProps.isPending &&
            !(scoreKeysAndProps.isError && !scoreKeysAndProps.data) &&
            !scoreAnalyticsValues.length && (
              <VisualizationFrame
                content={{
                  type: "empty",
                  message: scoreSelectorOptions.length
                    ? "Select a score to view analytics"
                    : "No data",
                }}
              />
            )}
          {!props.isLoading &&
            !scoreKeysAndProps.isPending &&
            !(scoreKeysAndProps.isError && !scoreKeysAndProps.data) && (
              <div className="[&_text]:fill-muted-foreground [&_tspan]:fill-muted-foreground grid grid-flow-row gap-4">
                {scoreAnalyticsValues.map(({ key: scoreKey }, index) => {
                  const scoreData = scoreKeyToData.get(scoreKey);
                  if (!scoreData) return null;
                  const { name, dataType, source } = scoreData;

                  return (
                    <div key={scoreKey}>
                      <div>{`${getScoreDataTypeIcon(dataType)} ${name} (${source.toLowerCase()})`}</div>
                      <div className="mt-2 grid gap-2 lg:grid-cols-2 lg:gap-4">
                        {/* aggregate */}
                        <div className="h-96 min-w-0">
                          {isCategoricalDataType(dataType) && (
                            <CategoricalScoreCard
                              projectId={props.projectId}
                              scoreData={scoreData}
                              globalFilterState={props.globalFilterState}
                              fromTimestamp={props.fromTimestamp}
                              toTimestamp={props.toTimestamp}
                              metricsVersion={props.metricsVersion}
                              schedulerId={props.schedulerId}
                            />
                          )}
                          {(isNumericDataType(dataType) ||
                            isBooleanDataType(dataType)) && (
                            <NumericScoreHistogramCard
                              projectId={props.projectId}
                              source={source}
                              name={name}
                              dataType={
                                dataType as Extract<
                                  ScoreDataTypeType,
                                  "NUMERIC" | "BOOLEAN"
                                >
                              }
                              globalFilterState={props.globalFilterState}
                              metricsVersion={props.metricsVersion}
                            />
                          )}
                        </div>
                        {/* timeseries */}
                        <div className="h-96 min-w-0">
                          {isCategoricalDataType(dataType) && (
                            <CategoricalScoreCard
                              projectId={props.projectId}
                              agg={props.agg}
                              scoreData={scoreData}
                              globalFilterState={props.globalFilterState}
                              fromTimestamp={props.fromTimestamp}
                              toTimestamp={props.toTimestamp}
                              metricsVersion={props.metricsVersion}
                              schedulerId={props.schedulerId}
                            />
                          )}
                          {(isNumericDataType(dataType) ||
                            isBooleanDataType(dataType)) && (
                            <NumericScoreTimeSeriesCard
                              agg={props.agg}
                              source={source}
                              name={name}
                              dataType={
                                dataType as Extract<
                                  ScoreDataTypeType,
                                  "NUMERIC" | "BOOLEAN"
                                >
                              }
                              projectId={props.projectId}
                              globalFilterState={props.globalFilterState}
                              fromTimestamp={props.fromTimestamp}
                              toTimestamp={props.toTimestamp}
                              metricsVersion={props.metricsVersion}
                              schedulerId={props.schedulerId}
                              syncId={props.syncId}
                              sync={props.sync}
                            />
                          )}
                        </div>
                      </div>
                      {scoreAnalyticsValues.length - 1 > index && (
                        <Separator className="mt-6 opacity-70" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
        </div>
      </Card>
    </div>
  );
}
