import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import {
  multiQueryConfigSaveSchema,
  singleChart,
  type MultiQueryConfig,
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { ChevronDown, ChevronRight } from "@langfuse/icons";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Button } from "@/src/components/design-system/Button/Button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { VisualizationFrame } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { supportsLogYAxis } from "@/src/features/widgets/chart-library/supportsLogYAxis.pure";
import { isTimeSeriesChart } from "@/src/features/widgets/chart-library/utils";
import { TimeRangePicker } from "@/src/components/date-picker";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import {
  usePresetLockedOn,
  usePresetsFooterLock,
} from "@/src/features/plan-locks/hooks";
import { PresetLockFooter } from "@/src/features/plan-locks/components/PresetLockFooter/PresetLockFooter";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  dashboardDateRangeAggregationSettings,
  toAbsoluteTimeRange,
  type TimeRange,
} from "@/src/utils/date-range-utils";
import { buildMultiQueryPlan, createMultiQueryTab } from "./multiQueryModel";
import { MultiQueryResultView } from "./MultiQueryResultView";
import { ChartTypePicker } from "./ChartTypePicker";
import { ChartEditorDialog } from "./ChartEditorDialog";
import { MultiQueryDisplayOptions } from "./MultiQueryDisplayOptions";
import { NumberTileThresholdFields } from "./NumberTileThresholdFields";
import { numberTileBandError } from "@/src/features/widgets/chart-library/prepareBigNumber";
import { MultiQueryTabSources } from "./MultiQueryTabSources";
import { MultiQueryTimeBuckets } from "./MultiQueryTimeBuckets";
import { CoarsenedTimeBucketsHint } from "./CoarsenedTimeBucketsHint";
import { previewPresetFor } from "./timeBuckets";
import {
  incompatibleTabUnits,
  numberFormatForUnitFormulas,
  unitName,
} from "./multiQueryTabEditing";
import {
  useMultiQueryWidget,
  type MultiQueryWidgetContext,
} from "./useMultiQueryWidget";

export function MultiQueryEditor({
  initial,
  isNew = !initial,
  chartType,
  projectId,
  dateRange,
  dashboardDefaultRange,
  filterState,
  readPath,
  onSave,
  onCancel,
  savePending = false,
  saveError,
}: MultiQueryWidgetContext & {
  initial: MultiQueryConfig | undefined;
  /** A prefilled draft, such as a template, still creates a widget. */
  isNew?: boolean;
  /** The open dashboard's saved default range, as a `dateRange` token. */
  dashboardDefaultRange?: string | null;
  /** The chart type a blank draft opens on. */
  chartType?: MultiQueryTab["display"]["chartType"];
  onSave: (config: MultiQueryConfig) => void | Promise<void>;
  onCancel: () => void;
  savePending?: boolean;
  saveError?: string;
}) {
  const [initialDraft] = useState(
    () =>
      initial ?? {
        title: "",
        description: "",
        queries: createMultiQueryTab().queries,
        display: {
          ...createMultiQueryTab().display,
          ...(chartType && { chartType }),
        },
      },
  );
  const { watch, setValue } = useForm<MultiQueryConfig>({
    defaultValues: initialDraft,
  });
  const config = watch();
  const [invalidFilters, setInvalidFilters] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [displayOpen, setDisplayOpen] = useState(false);
  const [mobileArea, setMobileArea] = useState("series");
  const [submitError, setSubmitError] = useState("");
  const [draftThresholdError, setDraftThresholdError] = useState<
    string | undefined
  >();
  const capture = usePostHogClientCapture();
  const active = singleChart(config);
  // What is checked, previewed and saved. The inputs keep editing `active`.
  const checked = numberFormatForUnitFormulas(active, readPath);
  const lookbackLimit = useEntitlementLimit("data-access-days");
  const presetLockedOn = usePresetLockedOn();
  const presetsFooterLock = usePresetsFooterLock();
  // The preview has its own range. The page keeps the one it had.
  const [pickedTimeRange, setPickedTimeRange] = useState<TimeRange>();
  // Without a page range, the preview follows the interval until a range is picked.
  const followedPreset = dateRange
    ? undefined
    : previewPresetFor(
        active.display,
        (preset) => presetLockedOn(preset) !== null,
      );
  const previewTimeRange = useMemo<TimeRange | undefined>(
    () => pickedTimeRange ?? (followedPreset && { range: followedPreset }),
    [pickedTimeRange, followedPreset],
  );
  const previewRange = useMemo(
    () =>
      (previewTimeRange && toAbsoluteTimeRange(previewTimeRange)) ?? undefined,
    [previewTimeRange],
  );
  const pageTimeRange = useDashboardDateRange({
    dashboardDefault: dashboardDefaultRange,
  }).timeRange;
  // Until a range is picked, the page's preset shows only when the editor was handed that window.
  // A preset's two ends are read from the clock separately, so its length can be off by a few milliseconds.
  const openedOn = (() => {
    if (!dateRange || !("range" in pageTimeRange)) return dateRange;
    const minutes =
      dashboardDateRangeAggregationSettings[
        pageTimeRange.range as keyof typeof dashboardDateRangeAggregationSettings
      ]?.minutes;
    const length = dateRange.to.getTime() - dateRange.from.getTime();
    return minutes && Math.abs(length - minutes * 60_000) < 1000
      ? pageTimeRange
      : dateRange;
  })();
  const context = {
    projectId,
    dateRange: previewRange ?? dateRange,
    filterState,
    readPath,
  };
  const activeFiltersComplete = !invalidFilters.size;
  const schema = multiQueryConfigSaveSchema.safeParse({
    ...config,
    formulas: checked.formulas,
    title: config.title.trim() || "Untitled chart",
  });
  const formulaErrors = new Map<MultiQueryFormula, string>();
  for (const issue of schema.error?.issues ?? []) {
    const [formulas, formulaIndex, field] = issue.path;
    if (
      formulas !== "formulas" ||
      typeof formulaIndex !== "number" ||
      field !== "expression"
    )
      continue;
    const formula = config.formulas?.[formulaIndex];
    if (formula && !formulaErrors.has(formula)) {
      formulaErrors.set(
        formula,
        formula.expression.trim()
          ? issue.message
          : "Choose a query or enter an expression.",
      );
    }
  }
  const incompleteFormulas = active.formulas?.some(
    (formula) => !formula.hidden && formulaErrors.has(formula),
  );
  const invalidFormulaIds = new Set(
    [...formulaErrors.keys()].map((formula) => formula.id),
  );
  const previewTab = incompleteFormulas
    ? {
        ...checked,
        formulas: checked.formulas?.filter(
          (formula) => !invalidFormulaIds.has(formula.id),
        ),
      }
    : checked;
  const runtime = useMultiQueryWidget(previewTab, context, true);
  const scopeNotes = runtime.plan?.warnings ?? [];
  const coarsened = runtime.plan?.coarsenedTimeBuckets;
  const plotUnits = incompatibleTabUnits(previewTab, readPath);
  const schemaIssue = !schema.success ? schema.error.issues[0] : undefined;
  const definitionError = (() => {
    if (!schema.success) return;
    try {
      buildMultiQueryPlan(active, { ...context, dateRange: runtime.dateRange });
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "Check the query configuration";
    }
  })();
  const schemaMessage =
    schemaIssue?.path[0] === "formulas" && schemaIssue.path[2] === "expression"
      ? undefined
      : schemaIssue?.message;
  const thresholdError =
    active.display.chartType === "NUMBER"
      ? (draftThresholdError ??
        numberTileBandError(active.display.thresholds) ??
        undefined)
      : undefined;
  const error =
    saveError ||
    submitError ||
    schemaMessage ||
    definitionError ||
    runtime.validationError ||
    thresholdError;
  const canSave =
    activeFiltersComplete &&
    schema.success &&
    !definitionError &&
    !runtime.validationError &&
    !thresholdError &&
    runtime.result.status === "complete" &&
    plotUnits.length === 0 &&
    !savePending;
  const track = (action: string, count?: number) =>
    capture("dashboard:block_interaction", {
      blockKind: "multiQuery",
      action,
      count,
      isV4: readPath === "v4",
    });
  const changeTab = (chart: MultiQueryTab) => {
    setValue("queries", chart.queries);
    setValue("display", chart.display);
    setValue("formulas", chart.formulas);
  };
  const chooseTable = () => {
    changeTab({
      ...active,
      display: { ...active.display, chartType: "PIVOT_TABLE" },
    });
    track("multi_query_chart_type_changed");
  };
  const changeInvalid = (sourceId: string, invalid: boolean) => {
    setInvalidFilters((prev) => {
      if (prev.has(sourceId) === invalid) return prev;
      const next = new Set(prev);
      if (invalid) next.add(sourceId);
      else next.delete(sourceId);
      return next;
    });
  };
  const save = async () => {
    if (!canSave || !schema.success) return;
    try {
      setSubmitError("");
      await onSave(schema.data);
    } catch {
      setSubmitError("The chart could not be saved. Try again.");
    }
  };
  const editor = (
    <div className="ph-no-capture -m-4 flex min-h-80 min-w-0 flex-1 flex-col border-t">
      {/* Everything outside the preview pane is saved with the widget. */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-5 py-3">
        <div className="min-w-0 flex-1 basis-40">
          <ChartTypePicker
            field
            value={active.display.chartType}
            onOpenChartType={() => track("multi_query_chart_type_opened")}
            onValueChange={(chartType) => {
              setDraftThresholdError(undefined);
              changeTab({
                ...active,
                display: {
                  ...active.display,
                  chartType,
                  thresholds:
                    chartType === "NUMBER"
                      ? active.display.thresholds
                      : undefined,
                },
              });
              track("multi_query_chart_type_changed");
            }}
          />
        </div>
        {isTimeSeriesChart(active.display.chartType) && (
          <div className="w-40 shrink-0">
            <MultiQueryTimeBuckets
              tab={active}
              onChange={changeTab}
              track={track}
            />
          </div>
        )}
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-[auto_1fr] md:grid-cols-[minmax(24rem,2fr)_minmax(0,3fr)]">
        <div className="flex min-w-0 items-center gap-1.5 px-5 py-4 md:col-start-2 md:pt-5 md:pb-0">
          <div className="shrink-0 md:hidden">
            <Tabs value={mobileArea} onValueChange={setMobileArea}>
              <Tabs.List
                variant="inset"
                size="sm"
                aria-label="Chart editor areas"
              >
                <Tabs.Trigger value="series" label="Queries" />
                <Tabs.Trigger value="preview" label="Preview" />
              </Tabs.List>
            </Tabs>
          </div>
          <h3 className="hidden text-sm font-bold lg:block">Preview</h3>
          <div
            className={`${mobileArea === "preview" ? "flex" : "hidden"} ml-auto min-w-0 items-center gap-1.5 md:flex`}
          >
            {scopeNotes.length > 0 ? (
              <InfoHint label="Filter scope" content={scopeNotes.join(" ")} />
            ) : null}
            {coarsened && <CoarsenedTimeBucketsHint coarsened={coarsened} />}
            <TimeRangePicker
              compact
              presetLockedOn={presetLockedOn}
              presetsFooter={
                presetsFooterLock && <PresetLockFooter {...presetsFooterLock} />
              }
              timeRange={previewTimeRange ?? openedOn}
              onTimeRangeChange={(timeRange) => {
                setPickedTimeRange(timeRange);
                track("multi_query_preview_range_changed");
              }}
              timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
              className="my-0 min-w-0"
              triggerClassName="h-6 max-w-full px-2 text-xs"
              disabled={
                lookbackLimit
                  ? {
                      before: new Date(
                        Date.now() - lookbackLimit * 24 * 60 * 60 * 1000,
                      ),
                    }
                  : undefined
              }
            />
          </div>
        </div>
        <div
          className={`${mobileArea === "series" ? "flex" : "hidden"} bg-muted/50 min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-5 md:col-start-1 md:row-span-2 md:row-start-1 md:flex md:border-r`}
        >
          {active.display.chartType === "NUMBER" && (
            <NumberTileThresholdFields
              thresholds={active.display.thresholds}
              onThresholds={(thresholds) =>
                changeTab({
                  ...active,
                  display: { ...active.display, thresholds },
                })
              }
              onDraftError={setDraftThresholdError}
            />
          )}
          <MultiQueryTabSources
            tab={active}
            context={context}
            onChange={changeTab}
            formulaErrors={formulaErrors}
            invalidSources={invalidFilters}
            onInvalidChange={changeInvalid}
            track={track}
          />
          <div
            className={
              active.display.chartType === "HISTOGRAM" ||
              active.display.chartType === "PIVOT_TABLE" ||
              supportsLogYAxis(active.display.chartType)
                ? "flex min-w-0 flex-col gap-2"
                : "hidden"
            }
          >
            <button
              type="button"
              aria-expanded={displayOpen}
              onClick={() => setDisplayOpen(!displayOpen)}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex w-fit items-center gap-1 rounded-sm text-sm focus-visible:ring-2 focus-visible:outline-hidden"
            >
              {displayOpen ? (
                <ChevronDown color="inherit" aria-hidden />
              ) : (
                <ChevronRight color="inherit" aria-hidden />
              )}
              Display options
            </button>
            {displayOpen && (
              <MultiQueryDisplayOptions
                tab={active}
                onChange={changeTab}
                track={track}
              />
            )}
          </div>
        </div>
        <div
          className={`${mobileArea === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-5 pt-0 md:col-start-2 md:flex md:pt-5`}
        >
          {plotUnits.length > 1 && (
            <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2 text-center">
              <p className="text-muted-foreground text-base">
                These queries use different units
              </p>
              <p className="text-muted-foreground text-xs">
                {plotUnits.map(unitName).join(" · ")}. Choose{" "}
                <InlineButton text="Table" onClick={chooseTable} /> to see the
                values together, or give each unit its own widget.
              </p>
            </div>
          )}
          {plotUnits.length === 0 &&
            (incompleteFormulas && !runtime.hasVisibleMetrics ? (
              <VisualizationFrame
                content={{
                  type: "empty",
                  message: "Complete the formula to preview its result.",
                }}
              />
            ) : (
              <div className="-mx-4 flex min-h-64 flex-1 flex-col">
                <MultiQueryResultView
                  key={active.id}
                  config={runtime.config}
                  runtime={runtime}
                  yScale={
                    supportsLogYAxis(active.display.chartType) &&
                    active.display.yScale === "log"
                      ? "symlog"
                      : "linear"
                  }
                />
              </div>
            ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t p-4">
        <div className="mr-auto min-w-0 text-xs">
          {error && (
            <p className="text-destructive" role="alert">
              {error}
            </p>
          )}
        </div>
        <Button
          text="Cancel"
          variant="secondary"
          onClick={onCancel}
          disabled={savePending}
        />
        <Button
          text={isNew ? "Add widget" : "Save widget"}
          variant="primary"
          onClick={save}
          disabled={!canSave}
          loading={savePending}
        />
      </div>
    </div>
  );
  return (
    <ChartEditorDialog
      title={isNew ? "New widget" : "Edit widget"}
      name={config.title}
      onNameChange={(title) => setValue("title", title)}
      description={config.description}
      onDescriptionChange={(description) =>
        setValue("description", description)
      }
      isSaving={savePending}
    >
      <Dialog.Body>{editor}</Dialog.Body>
    </ChartEditorDialog>
  );
}
