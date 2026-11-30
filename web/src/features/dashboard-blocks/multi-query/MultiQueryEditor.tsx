import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import {
  multiQueryConfigSaveSchema,
  type MultiQueryConfig,
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { ChevronDown, ChevronRight, RefreshCw } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { VisualizationFrame } from "@/src/components/design-system/charts/internal/VisualizationFrame/VisualizationFrame";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { formatDateRange } from "@/src/utils/date-range-utils";
import { buildMultiQueryPlan, createMultiQueryTab } from "./multiQueryModel";
import { MultiQueryResultView } from "./MultiQueryResultView";
import { ChartTypePicker } from "./ChartTypePicker";
import { InlineNameField } from "./InlineNameField";
import { MultiQueryDisplayOptions } from "./MultiQueryDisplayOptions";
import { MultiQueryTabSources } from "./MultiQueryTabSources";
import { incompatibleTabUnits, unitName } from "./multiQueryTabEditing";
import {
  useMultiQueryWidget,
  type MultiQueryWidgetContext,
} from "./useMultiQueryWidget";

const noInvalidSources: ReadonlySet<string> = new Set();

export function MultiQueryEditor({
  children,
  initial,
  initialTabId,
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
  initialTabId?: string;
  onSave: (
    config: MultiQueryConfig,
    activeTabId: string,
  ) => void | Promise<void>;
  onCancel: () => void;
  savePending?: boolean;
  saveError?: string;
}) {
  const [initialDraft] = useState(() => {
    if (!initial)
      return {
        title: "",
        description: "",
        tabs: [createMultiQueryTab()],
      };
    // A widget holds one chart. A definition with several charts opens on
    // the requested one and saves only that chart.
    const tab =
      initial.tabs.find((t) => t.id === initialTabId) ?? initial.tabs[0]!;
    return {
      ...initial,
      title: initial.tabs.length > 1 ? tab.label : initial.title,
      tabs: [tab],
    };
  });
  const { watch, setValue } = useForm<MultiQueryConfig>({
    defaultValues: initialDraft,
  });
  const config = watch();
  const [invalidFilters, setInvalidFilters] = useState<
    Map<string, ReadonlySet<string>>
  >(() => new Map());
  const [mobileArea, setMobileArea] = useState("series");
  const [displayOpen, setDisplayOpen] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const capture = usePostHogClientCapture();
  const active = config.tabs[0]!;
  const context = { projectId, dateRange, filterState, readPath };
  const activeFiltersComplete = !invalidFilters.get(active.id)?.size;
  const schema = multiQueryConfigSaveSchema.safeParse(config);
  const formulaErrors = new Map<MultiQueryFormula, string>();
  for (const issue of schema.error?.issues ?? []) {
    const [tabs, tabIndex, formulas, formulaIndex, field] = issue.path;
    if (
      tabs !== "tabs" ||
      typeof tabIndex !== "number" ||
      formulas !== "formulas" ||
      typeof formulaIndex !== "number" ||
      field !== "expression"
    )
      continue;
    const formula = config.tabs[tabIndex]?.formulas?.[formulaIndex];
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
    activeFiltersComplete,
  );
  const plotUnits = incompatibleTabUnits(previewTab, readPath);
  const firstInvalidTab = config.tabs.find(
    (t) => invalidFilters.get(t.id)?.size,
  );
  const schemaIssue = !schema.success ? schema.error.issues[0] : undefined;
  const mixedTab = config.tabs.find(
    (t) => incompatibleTabUnits(t, readPath).length > 1,
  );
  const checkedTab =
    activeFiltersComplete &&
    !runtime.validationError &&
    runtime.result.status === "complete";
  const definitionError = (() => {
    if (!schema.success) return;
    for (const tab of config.tabs) {
      try {
        buildMultiQueryPlan(tab, {
          ...context,
          dateRange: runtime.dateRange,
        });
      } catch (error) {
        return {
          tab,
          message:
            error instanceof Error
              ? error.message
              : "Check the series configuration",
        };
      }
    }
  })();
  const missingName = !config.title.trim();
  const schemaMessage =
    missingName ||
    (schemaIssue?.path[2] === "formulas" &&
      schemaIssue.path[4] === "expression")
      ? undefined
      : schemaIssue?.message;
  const error =
    saveError ||
    submitError ||
    (firstInvalidTab
      ? "Finish or remove the incomplete filter."
      : (schemaMessage ?? definitionError?.message ?? runtime.validationError));
  const canSave =
    checkedTab &&
    schema.success &&
    !firstInvalidTab &&
    !definitionError &&
    !mixedTab &&
    !savePending;
  const track = (action: string, count?: number) =>
    capture("dashboard:block_interaction", {
      blockKind: "multiQuery",
      action,
      count,
      isV4: readPath === "v4",
    });
  const changeTab = (tab: MultiQueryTab) =>
    setValue(
      "tabs",
      config.tabs.map((t) => (t.id === tab.id ? tab : t)),
    );
  const changeInvalid = (tabId: string, sourceId: string, invalid: boolean) => {
    setInvalidFilters((prev) => {
      const previous = prev.get(tabId) ?? noInvalidSources;
      if (previous.has(sourceId) === invalid) return prev;
      const next = new Set(previous);
      if (invalid) next.add(sourceId);
      else next.delete(sourceId);
      return new Map(prev).set(tabId, next);
    });
  };
  const save = async () => {
    if (!canSave || !schema.success) return;
    try {
      setSubmitError("");
      await onSave(schema.data, active.id);
    } catch {
      setSubmitError("The chart could not be saved. Try again.");
    }
  };
  const editor = (
    <div className="ph-no-capture -m-4 flex h-[min(75vh,54rem)] min-h-80 min-w-0 flex-col border-t">
      <div className="p-4 pb-0 md:hidden">
        <Tabs value={mobileArea} onValueChange={setMobileArea}>
          <Tabs.List variant="inset" size="sm" aria-label="Chart editor areas">
            <Tabs.Trigger value="series" label="Series" />
            <Tabs.Trigger value="preview" label="Preview" />
          </Tabs.List>
        </Tabs>
      </div>
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(31.25rem,1fr)_minmax(0,1fr)]">
        <div
          className={`${mobileArea === "series" ? "flex" : "hidden"} bg-muted/50 min-h-0 min-w-0 flex-col gap-4 overflow-y-auto p-5 md:flex md:border-r`}
        >
          {children}
          <MultiQueryTabSources
            tab={active}
            context={context}
            onChange={changeTab}
            formulaErrors={formulaErrors}
            invalidSources={invalidFilters.get(active.id) ?? noInvalidSources}
            onInvalidChange={(sourceId, invalid) =>
              changeInvalid(active.id, sourceId, invalid)
            }
            track={track}
          />
          <div className="flex min-w-0 flex-col gap-3">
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
          className={`${mobileArea === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-5 md:flex`}
        >
          <div className="flex shrink-0 items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold">Preview</h3>
              <p className="text-muted-foreground text-sm">
                {formatDateRange(runtime.dateRange.from, runtime.dateRange.to)}
              </p>
            </div>
            <IconButton
              label="Refresh preview"
              icon={RefreshCw}
              variant="outline"
              onClick={() => {
                runtime.refresh();
                track("multi_query_preview_refreshed");
              }}
            />
          </div>
          <ChartTypePicker
            field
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
          {!activeFiltersComplete && (
            <VisualizationFrame
              content={{
                type: "empty",
                message: "Complete the series filters",
              }}
            />
          )}
          {activeFiltersComplete && plotUnits.length > 1 && (
            <div className="flex min-h-40 flex-1 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm font-bold">
                These series use different units
              </p>
              <p className="text-muted-foreground text-xs">
                {plotUnits.map(unitName).join(" · ")}. Choose Table to see the
                values together, or give each unit its own widget.
              </p>
            </div>
          )}
          {activeFiltersComplete &&
            !plotUnits.length &&
            (incompleteFormulas && !runtime.hasVisibleMetrics ? (
              <VisualizationFrame
                content={{
                  type: "empty",
                  message: "Complete the formula to preview its result.",
                }}
              />
            ) : (
              <div className="flex min-h-64 shrink-0 flex-col">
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
          text={initial ? "Save widget" : "Add widget"}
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
        label: initial ? "Edit widget" : "New widget",
        control: (
          <div className="flex min-w-0 flex-col gap-1">
            <InlineNameField
              size="lg"
              label="Widget name"
              placeholder="Widget name"
              value={config.title}
              autoFocus={!initial}
              onChange={(title) => setValue("title", title)}
            />
            <input
              aria-label="Widget description"
              placeholder="Description"
              value={config.description}
              maxLength={10000}
              onChange={(e) => setValue("description", e.target.value)}
              className="text-muted-foreground placeholder:text-muted-foreground/70 hover:bg-muted focus:bg-muted -mx-1 min-w-0 rounded-sm border-0 bg-transparent px-1 py-0.5 text-sm leading-normal font-normal tracking-normal shadow-none outline-hidden focus:ring-0"
            />
          </div>
        ),
      }}
      size="xxl"
      noCapture
      requireExplicitClose={savePending}
    >
      <Dialog.Body>{editor}</Dialog.Body>
    </Dialog>
  );
}
