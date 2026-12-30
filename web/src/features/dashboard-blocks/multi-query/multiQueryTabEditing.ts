import {
  compileMultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { multiQueryTabUnits } from "./multiQueryFormulas";
import { chartUnitGroup } from "./multiQueryPresentation";

export function nextEditorId(prefix: string, existing: { id: string }[]) {
  let index = 1;
  while (existing.some((item) => item.id === prefix + index)) index++;
  return prefix + index;
}

export function unitName(unit: string) {
  return (
    {
      USD: "US dollars",
      milliseconds: "Duration",
      integer: "Count",
      number: "Number",
      percent: "Percentage",
      "tokens/s": "Tokens per second",
    }[unit] ?? unit.charAt(0).toUpperCase() + unit.slice(1)
  );
}

export function incompatibleTabUnits(
  tab: MultiQueryTab,
  readPath: ResolvedReadPath,
) {
  if (tab.display.chartType === "PIVOT_TABLE") return [];
  const units = [
    ...new Set([...multiQueryTabUnits(tab, readPath).values()].flat()),
  ];
  return new Set(units.map(chartUnitGroup)).size > 1 ? units : [];
}

const formulaReference = /[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*/g;

/**
 * A formula that starts using a query can leave the plot with mixed units.
 * When hiding the queries it uses leaves a single unit, hide them so the formula draws.
 */
export function hideFormulaSourcesOnUnitClash(
  before: MultiQueryTab,
  after: MultiQueryTab,
  formulaId: string,
  readPath: ResolvedReadPath,
): MultiQueryTab {
  const formula = after.formulas?.find((item) => item.id === formulaId);
  if (!formula || formula.hidden) return after;
  const previous = new Set(
    before.formulas
      ?.find((item) => item.id === formulaId)
      ?.expression.match(formulaReference),
  );
  let references: string[];
  try {
    references = compileMultiQueryFormula(formula.expression).references;
  } catch {
    return after;
  }
  if (references.every((reference) => previous.has(reference))) return after;
  if (incompatibleTabUnits(after, readPath).length === 0) return after;
  const used = new Set(references.map((reference) => reference.split(".")[0]));
  const hidden = {
    ...after,
    queries: after.queries.map((query) =>
      used.has(query.id) ? { ...query, hidden: true } : query,
    ),
  };
  // A formula that cannot be computed has no unit: hiding its queries would leave nothing to draw.
  return multiQueryTabUnits(hidden, readPath).has(formula.id) &&
    incompatibleTabUnits(hidden, readPath).length === 0
    ? hidden
    : after;
}

/**
 * A percentage needs a result without a unit. A percentage formula edited into a result
 * with a unit, such as a difference of counts or a cost ratio, is read as a number so it
 * still previews and saves.
 */
export function numberFormatForUnitFormulas(
  tab: MultiQueryTab,
  readPath: ResolvedReadPath,
): MultiQueryTab {
  if (!tab.formulas?.some((formula) => formula.format === "percent"))
    return tab;
  const units = multiQueryTabUnits(
    {
      ...tab,
      formulas: tab.formulas.map((formula) => ({
        ...formula,
        format: "number" as const,
        hidden: false,
      })),
    },
    readPath,
  );
  return {
    ...tab,
    formulas: tab.formulas.map((formula) => {
      const unit = units.get(formula.id)?.[0];
      return formula.format === "percent" && unit && unit !== "number"
        ? { ...formula, format: "number" as const }
        : formula;
    }),
  };
}
