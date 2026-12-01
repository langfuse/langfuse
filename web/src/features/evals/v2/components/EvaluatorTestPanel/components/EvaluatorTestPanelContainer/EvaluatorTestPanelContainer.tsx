import type { ReactNode } from "react";
import { TopicsTargetObject } from "@langfuse/shared";
import { useStore } from "zustand";

import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { EvaluatorTestPanel } from "@/src/features/evals/v2/components/EvaluatorTestPanel/EvaluatorTestPanel";
import { TestSectionContainer } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TestSection/components/TestSectionContainer/TestSectionContainer";
import { EvaluatorTestStrip } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorTestStrip/EvaluatorTestStrip";
import {
  selectHasValidModel,
  type EvaluatorSetupStore,
} from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

/** Off the trace-evals gate the panel tests observations; on it, `heading` picks the target. */
export function EvaluatorTestPanelContainer({
  projectId,
  store,
  sampleSelector,
  traceSampleSelector,
  heading,
  testResult,
  testPending,
  onRunTest,
}: {
  projectId: string;
  store: EvaluatorSetupStore;
  sampleSelector: ReactNode;
  traceSampleSelector: ReactNode;
  heading: ReactNode;
  testResult: unknown;
  testPending: boolean;
  onRunTest: () => void;
}) {
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const hasValidModel = useStore(store, selectHasValidModel);
  const isTraceTarget = useStore(
    store,
    (state) => state.targetObject === TopicsTargetObject,
  );

  if (!traceEvalsAvailable) {
    return (
      <EvaluatorTestPanel
        store={store}
        sampleSelector={sampleSelector}
        testSection={
          <TestSectionContainer
            projectId={projectId}
            store={store}
            hasValidModel={hasValidModel}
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
      store={store}
      pinTestSection
      heading={heading}
      sampleSelector={isTraceTarget ? traceSampleSelector : sampleSelector}
      testSection={
        <EvaluatorTestStrip
          projectId={projectId}
          store={store}
          testResult={testResult}
          testPending={testPending}
          onRunTest={onRunTest}
        />
      }
    />
  );
}
