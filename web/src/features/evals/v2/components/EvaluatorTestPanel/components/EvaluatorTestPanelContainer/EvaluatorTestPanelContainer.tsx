import type { ReactNode } from "react";
import { EvalTargetObject } from "@langfuse/shared";

import { useCanViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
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
  sessionSampleSelector,
  heading,
  testResult,
  testPending,
  onRunTest,
}: {
  projectId: string;
  sampleSelector: ReactNode;
  traceSampleSelector: ReactNode;
  sessionSampleSelector: ReactNode;
  heading: ReactNode;
  testResult: unknown;
  testPending: boolean;
  onRunTest: () => void;
}) {
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const sessionEvalsAvailable = useCanViewSessionEvals(projectId);
  const targetObject = useEvaluatorSetupStore((state) => state.targetObject);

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

  const sampleSelectors = {
    [EvalTargetObject.EVENT]: sampleSelector,
    [EvalTargetObject.TRACE_TRANSCRIPT]: traceSampleSelector,
    // Session evals can turn off while Sessions is selected, e.g. by leaving Internal view.
    [EvalTargetObject.SESSION_TRANSCRIPT]: sessionEvalsAvailable
      ? sessionSampleSelector
      : null,
  };

  return (
    <EvaluatorTestPanel
      pinTestSection
      heading={heading}
      sampleSelector={sampleSelectors[targetObject]}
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
