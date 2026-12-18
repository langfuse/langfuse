import { EvalTargetObject, isTraceTranscriptEvalType } from "@langfuse/shared";

import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { useCanViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

const TARGET_OBJECTS: EvaluatorTargetObject[] = [
  EvalTargetObject.EVENT,
  EvalTargetObject.TRACE_TRANSCRIPT,
  EvalTargetObject.SESSION_TRANSCRIPT,
];

export function SampleScopeSwitcher({
  projectId,
  onTargetObjectChange,
}: {
  projectId: string;
  onTargetObjectChange: (targetObject: EvaluatorTargetObject) => void;
}) {
  const targetObject = useEvaluatorSetupStore((state) => state.targetObject);
  const traceAvailable = useEvaluatorSetupStore((state) =>
    isTraceTranscriptEvalType(state.type),
  );
  const sessionEvalsAvailable = useCanViewSessionEvals(projectId);

  return (
    <div className="flex min-w-0 flex-1 items-baseline gap-3">
      <h2 className="text-base font-bold whitespace-nowrap">Evaluate</h2>
      <div className="min-w-0">
        <Tabs
          value={targetObject}
          onValueChange={(value) => {
            const next = TARGET_OBJECTS.find((target) => target === value);
            if (next) onTargetObjectChange(next);
          }}
        >
          <Tabs.List variant="inset" size="md" aria-label="Evaluate">
            <Tabs.Trigger
              value={EvalTargetObject.EVENT}
              label="Observations"
              tooltip="Evaluate one observation's input, output, and metadata."
            />
            {traceAvailable ? (
              <Tabs.Trigger
                value={EvalTargetObject.TRACE_TRANSCRIPT}
                label="Traces"
                tooltip="Evaluate all the messages within a trace as one transcript."
                releaseStatus="beta"
              />
            ) : (
              <Tabs.Trigger
                value={EvalTargetObject.TRACE_TRANSCRIPT}
                disabled
                title="Coming soon"
              >
                {/* The line height of a labelled tab, so both labels share a baseline. */}
                <span className="leading-normal">Traces</span>
                <FeatureReleaseStatus status="coming-soon" />
              </Tabs.Trigger>
            )}
            {traceAvailable && sessionEvalsAvailable ? (
              <Tabs.Trigger
                value={EvalTargetObject.SESSION_TRANSCRIPT}
                label="Sessions"
                tooltip="Evaluate all the messages within a session as one transcript."
                releaseStatus="beta"
              />
            ) : null}
          </Tabs.List>
        </Tabs>
      </div>
    </div>
  );
}
