import type { EvalTemplateType } from "@langfuse/shared";
import { useStore } from "zustand";

import {
  TestResultPanelView,
  type TestResultPanelTitle,
} from "@/src/features/evals/v2/components/Evaluators/Testing/components/TestResultPanelView/TestResultPanelView";
import { TestSection } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TestSection/TestSection";
import { TestRerunAction } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TestSection/components/TestRerunAction/TestRerunAction";
import { TestResultActions } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TestSection/components/TestResultActions/TestResultActions";
import { TestRunCard } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TestSection/components/TestRunCard/TestRunCard";
import { toTestResultPanelState } from "@/src/features/evals/v2/fns/evaluatorTesting/toTestResultPanelState";
import { useSampleTracePeekNavigation } from "@/src/features/evals/v2/hooks/useSampleTracePeekNavigation";
import type { EvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

const RESULT_TITLES: Record<
  Exclude<EvalTemplateType, "FACET">,
  TestResultPanelTitle
> = {
  LLM_AS_JUDGE: "LLM Output",
  CODE: "Code Output",
  DECISION_MODEL: "Decision Model Output",
};

export function TestSectionContainer({
  projectId,
  store,
  hasValidModel,
  testResult,
  testPending,
  onRunTest,
}: {
  projectId: string;
  store: EvaluatorSetupStore;
  hasValidModel: boolean;
  testResult: unknown;
  testPending: boolean;
  onRunTest: () => void;
}) {
  const type = useStore(store, (state) => state.type);
  const rawResultOpen = useStore(store, (state) => state.rawResultOpen);
  const { openPeek } = useSampleTracePeekNavigation(projectId);
  const executionTraceId =
    testResult &&
    typeof testResult === "object" &&
    "executionTraceId" in testResult &&
    typeof testResult.executionTraceId === "string"
      ? testResult.executionTraceId
      : null;
  const durationMs = readNumber(testResult, "durationMs");
  const estimatedCostUsd = readNumber(testResult, "estimatedCostUsd");

  return (
    <TestSection
      content={
        testResult === null && !testPending ? (
          <TestRunCard
            projectId={projectId}
            store={store}
            hasValidModel={hasValidModel}
            onRunTest={onRunTest}
          />
        ) : (
          <TestResultPanelView
            title={RESULT_TITLES[type]}
            result={toTestResultPanelState({
              type,
              isPending: testPending,
              result: testResult,
            })}
            durationMs={durationMs}
            estimatedCostUsd={estimatedCostUsd}
            rawOutput={testResult}
            rawOpen={rawResultOpen}
            onRawOpenChange={store.getState().actions.setRawResultOpen}
            traceActions={
              executionTraceId ? (
                <TestResultActions
                  executionTraceId={executionTraceId}
                  onOpenExecutionTrace={openPeek}
                />
              ) : undefined
            }
            rerunAction={
              <TestRerunAction
                projectId={projectId}
                store={store}
                hasValidModel={hasValidModel}
                isPending={testPending}
                onRerun={onRunTest}
              />
            }
          />
        )
      }
    />
  );
}

function readNumber(value: unknown, key: string) {
  if (!value || typeof value !== "object" || !(key in value)) return null;
  const metric = (value as Record<string, unknown>)[key];
  return typeof metric === "number" ? metric : null;
}
