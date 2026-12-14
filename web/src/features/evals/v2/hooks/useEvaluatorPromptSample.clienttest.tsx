import type { ReactNode } from "react";
import { EvalTargetObject } from "@langfuse/shared";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

import { useEvaluatorPromptSample } from "./useEvaluatorPromptSample";

const observationSample = { input: "observation input" };
const traceSample = { threads: [{ messages: [] }] };

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSetupSample", () => ({
  useEvaluatorSetupSample: () => observationSample,
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorTraceSample", () => ({
  useEvaluatorTraceSample: () => ({ sourceObject: traceSample }),
}));

describe("useEvaluatorPromptSample", () => {
  it("reads the trace transcript on trace messages", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { result, rerender } = renderHook(
      () => useEvaluatorPromptSample("project-1"),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <EvaluatorSetupStoreProvider store={store}>
            {children}
          </EvaluatorSetupStoreProvider>
        ),
      },
    );
    expect(result.current).toBe(observationSample);

    store.getState().actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    rerender();
    expect(result.current).toBe(traceSample);
  });
});
