import { EvalTargetObject, isTranscriptTargetObject } from "@langfuse/shared";
import { useId, useState } from "react";

import { Radio } from "@/src/components/design-system/Radio/Radio";
import { useCanViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { RuleSampleObservationSelector } from "@/src/features/evals/v2/components/Evaluators/Testing/components/RuleSampleObservationSelector/RuleSampleObservationSelector";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { ruleScopeCopy } from "@/src/features/evals/v2/constants/ruleScopeCopy";
import { env } from "@/src/env.mjs";
import { TranscriptRuleDelayedTrafficWarning } from "@/src/features/evals/v2/components/Rules/RuleSetup/components/TranscriptRuleDelayedTrafficWarning/TranscriptRuleDelayedTrafficWarning";
import { RuleIdleTime } from "@/src/features/evals/v2/components/Rules/RuleSetup/components/RuleIdleTime/RuleIdleTime";
import { useHasRecentDelayedTraceTraffic } from "@/src/features/evals/v2/hooks/useHasRecentDelayedTraceTraffic";
import { useRuleSetupStore } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import { RuleSamplingSection } from "./RuleSamplingSection";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
/** The rule scope is chosen on create and fixed on edit, or on create when `lockScope` is set. */
export function RuleFilterStep({
  projectId,
  mode,
  lockScope = false,
}: {
  projectId: string;
  mode: "create" | "edit";
  /** Fixes the scope on create when the caller already tested the evaluator against it. */
  lockScope?: boolean;
}) {
  const filter = useRuleSetupStore((state) => state.filter);
  const selectedObservationId = useRuleSetupStore(
    (state) => state.selectedObservation?.id ?? null,
  );
  const targetObject = useRuleSetupStore((state) => state.targetObject);
  const actions = useRuleSetupStore((state) => state.actions);
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const sessionEvalsAvailable = useCanViewSessionEvals(projectId);
  const [timeRange] = useState(() => {
    const to = new Date();
    return { from: new Date(to.getTime() - SEVEN_DAYS_MS), to };
  });
  const scopeGroupName = useId();
  const isTraceTranscript = targetObject === EvalTargetObject.TRACE_TRANSCRIPT;
  const isSessionTranscript =
    targetObject === EvalTargetObject.SESSION_TRANSCRIPT;
  const showDelayedTrafficWarning = useHasRecentDelayedTraceTraffic({
    projectId,
    enabled: isTranscriptTargetObject(targetObject),
  });
  // Trace and session scopes exist for event rules only, so experiment rules
  // keep the observation-only step and the observation option always means events.
  const scopeSelectable =
    (traceEvalsAvailable || isTranscriptTargetObject(targetObject)) &&
    targetObject !== EvalTargetObject.EXPERIMENT;
  const sessionScopeVisible = sessionEvalsAvailable || isSessionTranscript;
  const scopeLocked = mode === "edit" || lockScope;
  const scopeLockedNote =
    mode === "edit"
      ? "Scope is fixed after creation."
      : "Scope matches how the evaluator was tested.";
  const copy = ruleScopeCopy(targetObject, {
    scopeSelectable,
    sessionScopeVisible,
  });
  return (
    <Stepper
      number={1}
      title="Configure rule scope"
      description={copy.stepDescription}
    >
      {scopeSelectable && (
        <div
          role="radiogroup"
          aria-label="Scope"
          className="flex items-center gap-4"
        >
          <label className="flex items-center gap-2 text-sm">
            <Radio
              name={scopeGroupName}
              value={EvalTargetObject.EVENT}
              checked={!isTranscriptTargetObject(targetObject)}
              disabled={scopeLocked}
              onChange={() => actions.setTargetObject(EvalTargetObject.EVENT)}
            />
            Observation
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Radio
              name={scopeGroupName}
              value={EvalTargetObject.TRACE_TRANSCRIPT}
              checked={isTraceTranscript}
              disabled={scopeLocked}
              onChange={() =>
                actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT)
              }
            />
            Trace
          </label>
          {sessionScopeVisible ? (
            <label className="flex items-center gap-2 text-sm">
              <Radio
                name={scopeGroupName}
                value={EvalTargetObject.SESSION_TRANSCRIPT}
                checked={isSessionTranscript}
                disabled={scopeLocked}
                onChange={() =>
                  actions.setTargetObject(EvalTargetObject.SESSION_TRANSCRIPT)
                }
              />
              Session
            </label>
          ) : null}
          {scopeLocked ? (
            <span className="text-muted-foreground text-xs">
              {scopeLockedNote}
            </span>
          ) : null}
        </div>
      )}
      {showDelayedTrafficWarning && isTranscriptTargetObject(targetObject) ? (
        <TranscriptRuleDelayedTrafficWarning targetObject={targetObject} />
      ) : null}
      <RuleSampleObservationSelector
        projectId={projectId}
        timeRange={timeRange}
        filterState={filter}
        onFilterStateChange={actions.setFilter}
        tableName="evaluation-rule-matching-observations"
        selectedObservationId={selectedObservationId}
        onSelect={actions.setSelectedObservation}
        targetObject={targetObject}
        filterTitle={copy.filterTitle}
        filterDescription={copy.filterDescription}
        filterTooltip={copy.filterTooltip}
        onOpenTrace={(observation) => {
          if (!observation.traceId) return;
          const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";
          window.open(
            `${basePath}/project/${projectId}/traces/${observation.traceId}?observation=${observation.id}`,
            "_blank",
            "noopener,noreferrer",
          );
        }}
      />
      {isTranscriptTargetObject(targetObject) ? (
        <RuleIdleTime
          key={targetObject}
          projectId={projectId}
          targetObject={targetObject}
        />
      ) : null}
      <RuleSamplingSection {...copy.sampling} />
    </Stepper>
  );
}
