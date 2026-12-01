import { useState } from "react";
import { useStore } from "zustand";

import { EvaluatorTestStripView } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorTestStrip/EvaluatorTestStripView";
import { toTestResultPanelState } from "@/src/features/evals/v2/fns/evaluatorTesting/toTestResultPanelState";
import { useEvaluatorTestAvailability } from "@/src/features/evals/v2/hooks/useEvaluatorTestAvailability";
import { useSampleTracePeekNavigation } from "@/src/features/evals/v2/hooks/useSampleTracePeekNavigation";
import {
  selectHasValidModel,
  type EvaluatorSetupStore,
} from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

/** Connects the test strip to the setup store and the test availability check. */
export function EvaluatorTestStrip({
  projectId,
  store,
  testResult,
  testPending,
  onRunTest,
}: {
  projectId: string;
  store: EvaluatorSetupStore;
  testResult: unknown;
  testPending: boolean;
  onRunTest: () => void;
}) {
  const type = useStore(store, (state) => state.type);
  const hasValidModel = useStore(store, selectHasValidModel);
  const disabledReason = useEvaluatorTestAvailability({
    projectId,
    store,
    hasValidModel,
  });
  const { openPeek } = useSampleTracePeekNavigation(projectId);
  const [open, setOpen] = useState(false);
  const executionTraceId =
    testResult &&
    typeof testResult === "object" &&
    "executionTraceId" in testResult &&
    typeof testResult.executionTraceId === "string"
      ? testResult.executionTraceId
      : null;
  const panelState = toTestResultPanelState({
    type,
    // A re-run keeps the previous result on screen until the new one lands.
    isPending: testPending && !testResult,
    result: testResult,
  });

  return (
    <EvaluatorTestStripView
      store={store}
      open={open}
      onOpenChange={setOpen}
      state={panelState}
      testResult={testResult}
      isPending={testPending}
      disabledReason={disabledReason}
      onRunTest={() => {
        setOpen(true);
        onRunTest();
      }}
      executionTraceId={executionTraceId}
      onOpenExecutionTrace={openPeek}
    />
  );
}
