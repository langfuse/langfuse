import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

import { useEvaluatorTestAvailability } from "./useEvaluatorTestAvailability";

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSetupSample", () => ({
  useEvaluatorSetupSample: () => ({ id: "sample" }),
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorTraceSample", () => ({
  useEvaluatorTraceSample: () => ({
    sourceObject: undefined,
    unavailableReason: null,
  }),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    llmApiKey: {
      effective: {
        useQuery: () => ({ data: undefined }),
      },
    },
  },
}));

describe("useEvaluatorTestAvailability", () => {
  const store = createEvaluatorSetupStore({
    initialEvaluator: null,
    mode: "create",
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EvaluatorSetupStoreProvider store={store}>
      {children}
    </EvaluatorSetupStoreProvider>
  );

  beforeEach(() => {
    act(() => {
      store.getState().actions.setType("LLM_AS_JUDGE");
      store.getState().actions.setModelMode("default");
      store.getState().actions.setDefaultModel(null);
      store
        .getState()
        .actions.setSelectedObservation({ id: "sample" } as never);
    });
  });

  it("blocks LLM evaluator tests when no model is configured", () => {
    const { result } = renderHook(
      () => useEvaluatorTestAvailability("project-1"),
      { wrapper },
    );

    expect(result.current).toBe("Select a model before running a test.");

    act(() =>
      store
        .getState()
        .actions.setDefaultModel({ provider: "openai", model: "gpt-4o" }),
    );
    expect(result.current).toBeNull();

    act(() => {
      store.getState().actions.setDefaultModel(null);
      store.getState().actions.setType("CODE");
    });
    expect(result.current).toBeNull();
  });
});
