import type { ReactNode } from "react";
import { EvalTargetObject } from "@langfuse/shared";

import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { EvaluatorTestPanel } from "@/src/features/evals/v2/components/EvaluatorTestPanel/EvaluatorTestPanel";
import { TestSectionContainer } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TestSection/components/TestSectionContainer/TestSectionContainer";
import { EvaluatorTestStrip } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorTestStrip/EvaluatorTestStrip";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

/** Off the trace-evals gate the panel tests observations; on it, `heading` picks the target. */
export function EvaluatorTestPanelContainer({
  projectId,
  sampleSelector,
  traceSampleSelector,
  heading,
  testResult,
  testPending,
  onRunTest,
}: {
  projectId: string;
  sampleSelector: ReactNode;
  traceSampleSelector: ReactNode;
  heading: ReactNode;
  testResult: unknown;
  testPending: boolean;
  onRunTest: () => void;
}) {
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const isTraceTarget = useEvaluatorSetupStore(
    (state) => state.targetObject === EvalTargetObject.TRACE_TRANSCRIPT,
  );

  if (!traceEvalsAvailable) {
    return (
      <EvaluatorTestPanel
        sampleSelector={sampleSelector}
        testSection={
          <TestSectionContainer
            projectId={projectId}
            testResult={testResult}
            testPending={testPending}
            onRunTest={onRunTest}
          />
        }
      />
    );
  }

  return (
    <EvaluatorTestPanel
      pinTestSection
      heading={heading}
      sampleSelector={isTraceTarget ? traceSampleSelector : sampleSelector}
      testSection={
        <EvaluatorTestStrip
          projectId={projectId}
          testResult={testResult}
          testPending={testPending}
          onRunTest={onRunTest}
        />
      }
    />
  );
}
