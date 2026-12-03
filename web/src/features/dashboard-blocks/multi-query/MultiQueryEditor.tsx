import { useState } from "react";
import { useForm } from "react-hook-form";
import {
  multiQueryConfigSaveSchema,
  singleChart,
  type MultiQueryConfig,
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { ChevronDown, ChevronRight, RefreshCw } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { VisualizationFrame } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { buildMultiQueryPlan, createMultiQueryTab } from "./multiQueryModel";
import { MultiQueryResultView } from "./MultiQueryResultView";
import { ChartTypePicker } from "./ChartTypePicker";
import { EditorFieldRow } from "./EditorFieldRow";
import { ChartEditorDialog } from "./ChartEditorDialog";
import { MultiQueryDisplayOptions } from "./MultiQueryDisplayOptions";
import { MultiQueryTabSources } from "./MultiQueryTabSources";
import { incompatibleTabUnits, unitName } from "./multiQueryTabEditing";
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
  const capture = usePostHogClientCapture();
  const active = singleChart(config);
  const context = { projectId, dateRange, filterState, readPath };
  const activeFiltersComplete = !invalidFilters.size;
  const schema = multiQueryConfigSaveSchema.safeParse({
    ...config,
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
  const previewTab = incompleteFormulas
    ? {
        ...active,
        formulas: active.formulas?.filter(
          (formula) => !formulaErrors.has(formula),
        ),
      }
    : active;
  const runtime = useMultiQueryWidget(previewTab, context, true);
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
  const error =
    saveError ||
    submitError ||
    schemaMessage ||
    definitionError ||
    runtime.validationError;
  const canSave =
    activeFiltersComplete &&
    schema.success &&
    !definitionError &&
    !runtime.validationError &&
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
    <div className="ph-no-capture -m-4 flex h-[min(75vh,54rem)] min-h-80 min-w-0 flex-col border-t">
      <div className="p-4 pb-0 md:hidden">
        <Tabs value={mobileArea} onValueChange={setMobileArea}>
          <Tabs.List variant="inset" size="sm" aria-label="Chart editor areas">
            <Tabs.Trigger value="series" label="Queries" />
            <Tabs.Trigger value="preview" label="Preview" />
          </Tabs.List>
        </Tabs>
      </div>
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(31.25rem,1fr)_minmax(0,1fr)]">
        <div
          className={`${mobileArea === "series" ? "flex" : "hidden"} bg-muted/50 min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-5 md:flex md:border-r`}
        >
          <MultiQueryTabSources
            tab={active}
            context={context}
            onChange={changeTab}
            formulaErrors={formulaErrors}
            invalidSources={invalidFilters}
            onInvalidChange={changeInvalid}
            track={track}
          />
          <div className="flex min-w-0 flex-col gap-2">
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
              More options
            </button>
            {displayOpen && (
              <>
                <EditorFieldRow label="Description">
                  <div className="min-w-0 flex-1">
                    <Input
                      aria-label="Widget description"
                      value={config.description}
                      maxLength={10000}
                      onChange={(e) => setValue("description", e.target.value)}
                    />
                  </div>
                </EditorFieldRow>
                <MultiQueryDisplayOptions
                  tab={active}
                  onChange={changeTab}
                  track={track}
                />
              </>
            )}
          </div>
        </div>
        <div
          className={`${mobileArea === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-5 md:flex`}
        >
          <div className="flex shrink-0 items-start gap-2">
            <div className="min-w-0 shrink-0">
              <h3 className="text-sm font-bold">Preview</h3>
              <p className="text-muted-foreground text-sm">
                {formatDateRange(runtime.dateRange.from, runtime.dateRange.to)}
              </p>
            </div>
            <div className="-mt-1.5 min-w-0 flex-1">
              <ChartTypePicker
                field
                trailing={
                  <IconButton
                    label="Refresh preview"
                    icon={RefreshCw}
                    onClick={() => {
                      runtime.refresh();
                      track("multi_query_preview_refreshed");
                    }}
                  />
                }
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
            </div>
          </div>
          {plotUnits.length > 1 && (
            <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-bold">
                These queries use different units
              </p>
              <p className="text-muted-foreground text-xs">
                {plotUnits.map(unitName).join(" · ")}. Choose Table to see the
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
      isSaving={savePending}
    >
      <Dialog.Body>{editor}</Dialog.Body>
    </ChartEditorDialog>
  );
}
