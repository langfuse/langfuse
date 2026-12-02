import { useRef, useState } from "react";
import {
  type MultiQueryFormula,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import {
  QueryInput,
  useQueryInputController,
} from "@/src/components/design-system/fields/QueryInput/QueryInput";
import {
  formatMultiQueryFormula,
  parseMultiQueryFormulaInput,
  formulaOperands,
} from "./formulaOperands";
import { formulaInputTokens, formulaSuggestions } from "./formulaInputModel";
import { multiQueryMetricLabel } from "./multiQueryModel";

const syntaxHints = new Map([
  [
    "Unexpected formula token",
    "Separate values with an operator and check the parentheses.",
  ],
  [
    "Expected a metric or number",
    "Enter a metric or number to finish the expression.",
  ],
  ["Missing closing parenthesis", "Add a closing parenthesis."],
  [
    "Reference at least one metric from this chart",
    "Include at least one metric from this chart.",
  ],
]);

export function MultiQueryFormulaInput({
  tab,
  formula,
  validationMessage,
  onChange,
  track,
}: {
  tab: MultiQueryTab;
  formula: MultiQueryFormula;
  validationMessage?: string;
  onChange: (formula: MultiQueryFormula) => void;
  track: (action: string) => void;
}) {
  const controller = useQueryInputController();
  const [focused, setFocused] = useState(false);
  const [revealError, setRevealError] = useState(false);
  // Keep the text under the caret intact when a typed shortcut such as "A"
  // already resolves to a series but could also be the start of a longer name.
  const [draft, setDraft] = useState<{ text: string; formatted: string }>();
  const beforeEdit = useRef(formula.expression);
  const formatted = formatMultiQueryFormula(tab, formula.expression);
  const value =
    focused && draft?.formatted === formatted ? draft.text : formatted;
  const operands = formulaOperands(tab).map(
    ({ label, inputText, metric, query }) => ({
      label,
      inputText,
      metric: multiQueryMetricLabel(metric),
      scalar: metric.aggregation !== "histogram",
      queryName: query.label.trim(),
    }),
  );
  const [first, second] = operands.filter((op) => op.scalar);
  const example = second
    ? `${first!.inputText} + ${second.inputText}`
    : `${first?.inputText ?? "A"} * 100`;
  const tokens = formulaInputTokens(value, operands);
  const tokenError = tokens.find((t) => t.error)?.error;
  const message =
    tokenError ??
    (value.trim()
      ? (syntaxHints.get(validationMessage ?? "") ?? validationMessage)
      : "Enter an expression or remove this formula to save.");
  const diagnostic = revealError || !focused ? message : undefined;
  const update = (next: string) => {
    setRevealError(false);
    const expression = parseMultiQueryFormulaInput(tab, next);
    const named = formatMultiQueryFormula(tab, expression);
    setDraft(named === next ? undefined : { text: next, formatted: named });
    onChange({ ...formula, expression });
  };
  const id = tab.id + "-" + formula.id;
  return (
    <div
      className="min-w-0 flex-1"
      onFocusCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(true);
          beforeEdit.current = formula.expression;
        }
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
          setDraft(undefined);
        }
      }}
    >
      <QueryInput
        inputId={id}
        label="Formula expression"
        value={value}
        placeholder={`e.g. ${example}`}
        controller={controller}
        tokens={
          diagnostic
            ? tokens.map((t) => (t.error ? { ...t, kind: "invalid" } : t))
            : tokens
        }
        diagnostics={diagnostic ? [{ message: diagnostic }] : []}
        completions={
          controller.autocompleteOpen
            ? formulaSuggestions(
                value,
                controller.selectionSnapshot.end,
                operands,
                tokens,
                (kind) =>
                  track(
                    kind === "metric"
                      ? "multi_query_formula_operand_inserted"
                      : "multi_query_formula_operator_inserted",
                  ),
              )
            : null
        }
        onValueChange={update}
        onCommit={(next, reason) => {
          setRevealError(
            Boolean(next.trim() || beforeEdit.current.trim()) ||
              reason === "enter",
          );
          const stored = parseMultiQueryFormulaInput(tab, next).trim();
          if (reason === "blur" && beforeEdit.current.trim() !== stored) {
            track("multi_query_formula_edited");
            beforeEdit.current = stored;
          }
          return message ? null : formatMultiQueryFormula(tab, stored);
        }}
        areEquivalent={(left, right) => left.trim() === right.trim()}
        onRemoveToken={(token) =>
          update(value.slice(0, token.from) + value.slice(token.to))
        }
      />
    </div>
  );
}
