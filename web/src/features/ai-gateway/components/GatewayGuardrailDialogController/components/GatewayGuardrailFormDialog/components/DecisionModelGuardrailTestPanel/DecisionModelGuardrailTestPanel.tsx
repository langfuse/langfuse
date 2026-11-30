import { useId } from "react";
import { FlaskConical } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Textarea } from "@/src/components/ui/textarea";
import {
  ConnectionTestStatus,
  type ConnectionTestFailure,
} from "@/src/features/ai-gateway/components/ConnectionTestStatus/ConnectionTestStatus";
import type { DecisionModelGuardrailTestQuestionResult } from "@/src/features/ai-gateway/server/guardrails/validateDecisionModelGuardrail";
import type { GatewayGuardrailUiAction } from "@/src/features/ai-gateway/types/gatewayGuardrail";

export type DecisionModelGuardrailTestPanelProps = {
  value: string;
  onChange: (value: string) => void;
  action: GatewayGuardrailUiAction;
  canRun: boolean;
  isPending: boolean;
  outcome: {
    status: "pending" | "success" | "error";
    failure?: ConnectionTestFailure;
    decisionModelResults?: DecisionModelGuardrailTestQuestionResult[];
  } | null;
  onRunTest: () => void;
};

/**
 * Right-hand split-panel test runner for decision-model guardrails. Runs a
 * live `/v1/decisions` call against sample text and shows per-question scores.
 */
export function DecisionModelGuardrailTestPanel({
  value,
  onChange,
  action,
  canRun,
  isPending,
  outcome,
  onRunTest,
}: DecisionModelGuardrailTestPanelProps) {
  const inputId = useId();
  const results =
    outcome?.status === "success" ? (outcome.decisionModelResults ?? []) : null;
  const anyMatched = Boolean(results?.some((result) => result.matched));
  const matchBadgeColor = action === "BLOCK" ? "error" : "warning";
  const matchLabel = action === "BLOCK" ? "Block" : "Log";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="text-foreground inline-flex items-center gap-1.5 text-sm leading-none font-bold"
        >
          <FlaskConical size="base" color="muted" aria-hidden />
          <span>Test</span>
        </label>
        {results && results.length > 0 ? (
          <Badge
            color={anyMatched ? matchBadgeColor : "success"}
            text={
              anyMatched ? `Matches (${matchLabel.toLowerCase()})` : "No match"
            }
          />
        ) : null}
      </div>

      <p className="text-muted-foreground text-xs leading-relaxed">
        Paste sample text to score against your questions using the thresholds
        on the left. Each run calls your decision model.
      </p>

      <Textarea
        id={inputId}
        rows={5}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Paste a sample input to score against your questions…"
        className="ph-no-capture min-h-28 resize-y"
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          text={results ? "Run test again" : "Run test"}
          loading={isPending}
          disabled={!canRun || isPending}
          onClick={onRunTest}
        />
        {!canRun && !isPending ? (
          <span className="text-muted-foreground text-xs">
            Select a model, complete your questions, and enter sample text.
          </span>
        ) : null}
      </div>

      {outcome?.status === "error" ? (
        <ConnectionTestStatus status="error" failure={outcome.failure} />
      ) : null}

      {results && results.length > 0 ? (
        <div className="flex flex-col gap-2 pt-1">
          <span className="text-muted-foreground text-xs font-medium">
            Results
          </span>
          <ul className="border-border divide-border flex flex-col divide-y rounded-md border">
            {results.map((result) => (
              <li
                key={result.id}
                className="flex items-start justify-between gap-2.5 p-2.5 text-xs"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className="text-foreground truncate font-medium"
                    title={result.question}
                  >
                    {result.question}
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    Score {result.probability.toFixed(2)} (threshold ≥{" "}
                    {result.threshold.toFixed(2)})
                  </span>
                </div>
                <Badge
                  color={result.matched ? matchBadgeColor : "success"}
                  text={result.matched ? matchLabel : "Pass"}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
