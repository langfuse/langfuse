import { useRef, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import {
  multiQueryConfigSaveSchema,
  singleChart,
  type MultiQueryConfig,
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { PauseIcon, PlayIcon, RefreshCw, PencilIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { WidgetNameDialog } from "./WidgetNameDialog";
import { Input } from "@/src/components/design-system/Input/Input";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { VisualizationFrame } from "@/src/components/design-system/charts/internal/VisualizationFrame/VisualizationFrame";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { InlineFilterState } from "@/src/features/filters/components/filter-builder";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { buildMultiQueryPlan, createMultiQueryTab } from "./multiQueryModel";
import { MultiQueryResultView } from "./MultiQueryResultView";
import { ChartTypePicker } from "./ChartTypePicker";
import { MultiQueryTabSources } from "./MultiQueryTabSources";
import { incompatibleTabUnits, unitName } from "./multiQueryTabEditing";
import {
  useMultiQueryWidget,
  type MultiQueryWidgetContext,
} from "./useMultiQueryWidget";

export function MultiQueryEditor({
  children,
  initial,
  projectId,
  dateRange,
  filterState,
  readPath,
  onSave,
  onCancel,
  savePending = false,
  saveError,
}: MultiQueryWidgetContext & {
  children: ReactNode;
  initial: MultiQueryConfig | undefined;
  onSave: (config: MultiQueryConfig) => void | Promise<void>;
  onCancel: () => void;
  savePending?: boolean;
  saveError?: string;
}) {
  const [initialDraft] = useState(
    () =>
      initial ?? {
        title: "New chart",
        description: "",
        queries: createMultiQueryTab().queries,
        display: createMultiQueryTab().display,
      },
  );
  const { watch, setValue } = useForm<MultiQueryConfig>({
    defaultValues: initialDraft,
  });
  const config = watch();
  const widgetTitle = useRef<HTMLButtonElement>(null);
  const [invalidFilters, setInvalidFilters] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [enabled, setEnabled] = useState(true);
  const [mobileArea, setMobileArea] = useState("series");
  const [submitError, setSubmitError] = useState("");
  const capture = usePostHogClientCapture();
  const active = singleChart(config);
  const context = { projectId, dateRange, filterState, readPath };
  const activeFiltersComplete = !invalidFilters.size;
  const schema = multiQueryConfigSaveSchema.safeParse(config);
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
          : "Choose a series or enter an expression.",
      );
    }
  }
  const incompleteFormulas = active.formulas?.some(
    (formula) => !formula.hidden && formulaErrors.has(formula),
  );
  const previewTab = incompleteFormulas
    ? {
        ...active,
        formulas: active.formulas?.filter(
          (formula) => !formulaErrors.has(formula),
        ),
      }
    : active;
  const runtime = useMultiQueryWidget(
    previewTab,
    context,
    enabled && activeFiltersComplete,
  );
  const plotUnits = incompatibleTabUnits(previewTab, readPath);
  const schemaIssue = !schema.success ? schema.error.issues[0] : undefined;
  const definitionError = (() => {
    if (!schema.success) return;
    try {
      buildMultiQueryPlan(active, { ...context, dateRange: runtime.dateRange });
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "Check the series configuration";
    }
  })();
  const schemaMessage =
    schemaIssue?.path[0] === "formulas" && schemaIssue.path[2] === "expression"
      ? undefined
      : schemaIssue?.message;
  const error =
    saveError ||
    submitError ||
    (!activeFiltersComplete
      ? "Finish or remove the incomplete filter."
      : (schemaMessage ?? definitionError ?? runtime.validationError));
  const canSave =
    enabled &&
    activeFiltersComplete &&
    schema.success &&
    !definitionError &&
    !runtime.validationError &&
    runtime.result.status === "complete" &&
    !plotUnits.length &&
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
    <div className="ph-no-capture flex h-[min(75vh,54rem)] min-h-80 min-w-0 flex-col gap-3">
      <div className="md:hidden">
        <Tabs value={mobileArea} onValueChange={setMobileArea}>
          <Tabs.List variant="inset" size="sm" aria-label="Chart editor areas">
            <Tabs.Trigger value="series" label="Series" />
            <Tabs.Trigger value="preview" label="Preview" />
          </Tabs.List>
        </Tabs>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)]">
        <div
          className={`${mobileArea === "series" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-3 overflow-y-auto md:flex`}
        >
          <details
            className="text-xs"
            open={config.description ? true : undefined}
          >
            <summary className="text-muted-foreground cursor-pointer">
              Description
            </summary>
            <div className="pt-2">
              <Input
                aria-label="Chart description"
                value={config.description}
                maxLength={10000}
                onChange={(e) => setValue("description", e.target.value)}
              />
            </div>
          </details>
          <MultiQueryTabSources
            tab={active}
            context={context}
            onChange={changeTab}
            formulaErrors={formulaErrors}
            invalidSources={invalidFilters}
            onInvalidChange={changeInvalid}
            track={track}
          />
        </div>
        <div
          className={`${mobileArea === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-2 [--multi-query-plot-height:clamp(16rem,38vh,30rem)] md:flex`}
        >
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold">Live preview</h3>
              <p className="text-muted-foreground text-xs">
                {formatDateRange(runtime.dateRange.from, runtime.dateRange.to)}
              </p>
              {filterState.length > 0 && (
                <details className="text-muted-foreground text-xs">
                  <summary className="cursor-pointer">
                    Dashboard filters ({filterState.length})
                  </summary>
                  <div className="flex flex-wrap gap-1">
                    <InlineFilterState
                      filterState={filterState}
                      className="m-0"
                    />
                  </div>
                </details>
              )}
            </div>
            <div className="flex items-center gap-1">
              <ChartTypePicker
                value={active.display.chartType}
                onOpenChartType={() => track("multi_query_chart_type_opened")}
                onValueChange={(chartType) => {
                  changeTab({
                    ...active,
                    display: { ...active.display, chartType },
                  });
                  track("multi_query_chart_type_changed");
                }}
              />
              <IconButton
                label={enabled ? "Pause preview" : "Resume preview"}
                icon={enabled ? PauseIcon : PlayIcon}
                size="sm"
                onClick={() => {
                  setEnabled(!enabled);
                  track(
                    enabled
                      ? "multi_query_preview_paused"
                      : "multi_query_preview_resumed",
                  );
                }}
              />
              <IconButton
                label="Refresh preview"
                icon={RefreshCw}
                size="sm"
                disabled={!enabled}
                onClick={() => {
                  runtime.refresh();
                  track("multi_query_preview_refreshed");
                }}
              />
            </div>
          </div>
          {(!activeFiltersComplete || !enabled) && (
            <VisualizationFrame
              content={{
                type: "empty",
                message: !enabled
                  ? "Preview paused"
                  : "Complete the series filters",
              }}
            />
          )}
          {activeFiltersComplete && enabled && plotUnits.length > 1 && (
            <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-bold">
                These series use different units
              </p>
              <p className="text-muted-foreground text-xs">
                {plotUnits.map(unitName).join(" · ")}. Create a separate widget
                for each unit, or choose Table to see the values together.
              </p>
            </div>
          )}
          {activeFiltersComplete &&
            enabled &&
            !plotUnits.length &&
            (incompleteFormulas && !runtime.hasVisibleMetrics ? (
              <VisualizationFrame
                content={{
                  type: "empty",
                  message: "Complete the formula to preview its result.",
                }}
              />
            ) : (
              <>
                {incompleteFormulas && (
                  <p className="text-muted-foreground text-xs">
                    The preview includes only complete series and formulas.
                  </p>
                )}
                <MultiQueryResultView
                  key={active.id}
                  config={runtime.config}
                  runtime={runtime}
                />
              </>
            ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t pt-3">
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
          text={initial ? "Save chart" : "Add chart"}
          variant="primary"
          onClick={save}
          disabled={!canSave}
          loading={savePending}
        />
      </div>
    </div>
  );
  return (
    <Dialog
      title={{
        label: config.title,
        control: (
          <DialogController
            renderDialog={({ closeDialog }) => (
              <WidgetNameDialog
                title="Rename widget"
                fieldLabel="Widget name"
                initialName={config.title}
                submitLabel="Rename"
                onClose={closeDialog}
                returnFocus={() => widgetTitle.current?.focus()}
                onConfirm={(name) => {
                  if (name === config.title) return;
                  setValue("title", name);
                  track("multi_query_widget_renamed");
                }}
              />
            )}
          >
            {({ openDialog }) => (
              <button
                type="button"
                ref={widgetTitle}
                onClick={() => openDialog()}
                aria-label={`Rename widget, ${config.title}`}
                disabled={savePending}
                className="hover:bg-accent focus-visible:ring-ring -ms-2 inline-flex min-h-8 max-w-full items-center gap-2 rounded-md px-2 py-1 text-left leading-6 focus-visible:ring-2 focus-visible:outline-hidden"
              >
                <span className="truncate" title={config.title}>
                  {config.title}
                </span>
                <PencilIcon size="sm" color="muted" aria-hidden />
              </button>
            )}
          </DialogController>
        ),
      }}
      size="xxl"
      noCapture
      requireExplicitClose={savePending}
    >
      <Dialog.Body>
        {children}
        {editor}
      </Dialog.Body>
    </Dialog>
  );
}
