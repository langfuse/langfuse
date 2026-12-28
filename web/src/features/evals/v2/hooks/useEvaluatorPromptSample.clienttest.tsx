import type { ReactNode } from "react";
import { EvalTargetObject } from "@langfuse/shared";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

import { useEvaluatorPromptSample } from "./useEvaluatorPromptSample";

const observationSample = { input: "observation input" };
const traceSample = { threads: [{ messages: [] }] };
const sessionSample = { threads: [{ messages: [{ role: "user" }] }] };
const timeRange = { from: new Date(0), to: new Date(0) };

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSetupSample", () => ({
  useEvaluatorSetupSample: () => observationSample,
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorTraceSample", () => ({
  useEvaluatorTraceSample: () => ({ sourceObject: traceSample }),
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSessionSample", () => ({
  useEvaluatorSessionSample: () => ({ sourceObject: sessionSample }),
}));

describe("useEvaluatorPromptSample", () => {
  it("reads the session transcript on session messages", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    store
      .getState()
      .actions.setTargetObject(EvalTargetObject.SESSION_TRANSCRIPT);
    const { result } = renderHook(
      () => useEvaluatorPromptSample({ projectId: "project-1", timeRange }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <EvaluatorSetupStoreProvider store={store}>
            {children}
          </EvaluatorSetupStoreProvider>
        ),
      },
    );
    expect(result.current).toBe(sessionSample);
  });

  it("reads the trace transcript on trace messages", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { result } = renderHook(
      () => useEvaluatorPromptSample({ projectId: "project-1", timeRange }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <EvaluatorSetupStoreProvider store={store}>
            {children}
          </EvaluatorSetupStoreProvider>
        ),
      },
    );
    expect(result.current).toBe(observationSample);

    act(() => {
      store
        .getState()
        .actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    });
    expect(result.current).toBe(traceSample);
  });
});
