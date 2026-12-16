import {
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { BracesIcon, PlusIcon } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { MultiQuerySourceEditor } from "./MultiQuerySourceEditor";
import { MultiQueryFormulaEditor } from "./MultiQueryFormulaEditor";
import { MultiQueryRowLimit } from "./MultiQueryRowLimit";
import { MultiQueryTimeBuckets } from "./MultiQueryTimeBuckets";
import { createMultiQueryTab, type MultiQueryPlan } from "./multiQueryModel";
import { isTimeSeriesChart } from "@/src/features/widgets/chart-library/utils";
import {
  hideFormulaSourcesOnUnitClash,
  nextEditorId,
} from "./multiQueryTabEditing";
import { type MultiQueryWidgetContext } from "./useMultiQueryWidget";

export function MultiQueryTabSources({
  tab,
  context,
  onChange,
  invalidSources,
  formulaErrors,
  onInvalidChange,
  coarsenedTimeBuckets,
  track,
}: {
  tab: MultiQueryTab;
  context: MultiQueryWidgetContext;
  onChange: (tab: MultiQueryTab) => void;
  invalidSources: ReadonlySet<string>;
  formulaErrors: ReadonlyMap<MultiQueryFormula, string>;
  onInvalidChange: (id: string, invalid: boolean) => void;
  coarsenedTimeBuckets: MultiQueryPlan["coarsenedTimeBuckets"];
  track: (action: string, count?: number) => void;
}) {
  const formulas = tab.formulas ?? [];
  const ids = [...tab.queries, ...formulas];
  const hasRowLimit = [
    "PIVOT_TABLE",
    "VERTICAL_BAR",
    "HORIZONTAL_BAR",
    "PIE",
  ].includes(tab.display.chartType);
  const timeBucketsRow = isTimeSeriesChart(tab.display.chartType) && (
    <MultiQueryTimeBuckets
      tab={tab}
      onChange={onChange}
      coarsened={coarsenedTimeBuckets}
      track={track}
    />
  );
  const chartSettingsRow = hasRowLimit ? (
    <MultiQueryRowLimit tab={tab} onChange={onChange} />
  ) : (
    timeBucketsRow
  );
  const addSource = (source?: MultiQueryTab["queries"][number]) => {
    const id = nextEditorId("series_", ids);
    const query = source
      ? {
          ...structuredClone(source),
          id,
        }
      : {
          ...createMultiQueryTab().queries[0]!,
          id,
        };
    onChange({ ...tab, queries: [...tab.queries, query] });
    track(
      source ? "multi_query_series_duplicated" : "multi_query_series_added",
      tab.queries.length + 1,
    );
  };
  const addFormula = () => {
    const id = nextEditorId("formula_", ids);
    onChange({
      ...tab,
      formulas: [
        ...formulas,
        {
          id,
          label: "",
          expression: "",
          format: "number",
        },
      ],
    });
    requestAnimationFrame(() =>
      document.getElementById(tab.id + "-" + id)?.focus(),
    );
    track("multi_query_formula_added", formulas.length + 1);
  };
  return (
    <>
      {tab.queries.map((source, index) => (
        <MultiQuerySourceEditor
          key={source.id}
          source={source}
          chartType={tab.display.chartType}
          index={index}
          context={context}
          lastRow={index === 0 ? chartSettingsRow : undefined}
          onHasInvalidFiltersChange={(invalid) =>
            onInvalidChange(source.id, invalid)
          }
          onChange={(next) =>
            onChange({
              ...tab,
              queries: tab.queries.map((q) => (q.id === source.id ? next : q)),
            })
          }
          onDuplicate={
            tab.queries.length < 5 && !invalidSources.has(source.id)
              ? () => addSource(source)
              : undefined
          }
          onRemove={
            tab.queries.length > 1
              ? () => {
                  onInvalidChange(source.id, false);
                  onChange({
                    ...tab,
                    queries: tab.queries.filter((q) => q.id !== source.id),
                  });
                  track("multi_query_series_removed", tab.queries.length - 1);
                }
              : undefined
          }
        />
      ))}
      {formulas.map((formula) => (
        <MultiQueryFormulaEditor
          key={formula.id}
          tab={tab}
          formula={formula}
          validationMessage={formulaErrors.get(formula)}
          track={track}
          onChange={(next) => {
            const changed = {
              ...tab,
              formulas: formulas.map((f) => (f.id === formula.id ? next : f)),
            };
            onChange(
              hideFormulaSourcesOnUnitClash(
                tab,
                changed,
                formula.id,
                context.readPath,
              ),
            );
          }}
          onRemove={() => {
            onChange({
              ...tab,
              formulas: formulas.filter((f) => f.id !== formula.id),
            });
            track("multi_query_formula_removed", formulas.length - 1);
          }}
        />
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          text="Add query"
          size="sm"
          variant="outline"
          icon={PlusIcon}
          disabled={tab.queries.length >= 5}
          onClick={() => addSource()}
        />
        <Button
          text="Add formula"
          size="sm"
          variant="outline"
          icon={BracesIcon}
          disabled={formulas.length >= 5}
          onClick={addFormula}
        />
      </div>
    </>
  );
}
