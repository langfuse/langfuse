import type { ReactNode } from "react";
import { EvalTargetObject, TopicsTargetObject } from "@langfuse/shared";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

import { useEvaluatorTestAvailability } from "./useEvaluatorTestAvailability";

const mocks = vi.hoisted(() => ({
  useEvaluatorTraceSample: vi.fn(),
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSetupSample", () => ({
  useEvaluatorSetupSample: () => ({ id: "sample" }),
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorTraceSample", () => ({
  useEvaluatorTraceSample: mocks.useEvaluatorTraceSample,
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
    mocks.useEvaluatorTraceSample.mockReturnValue({
      sourceObject: null,
      cutoff: false,
      isPending: false,
      unavailableReason: null,
      error: null,
    });
    act(() => {
      store.getState().actions.setTargetObject(EvalTargetObject.EVENT);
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

  it("blocks trace evaluator tests when the transcript exceeds the character limit or has no messages", () => {
    act(() => {
      store.getState().actions.setTargetObject(TopicsTargetObject);
      store
        .getState()
        .actions.setSelectedObservation({ id: "sample" } as never);
      store
        .getState()
        .actions.setDefaultModel({ provider: "openai", model: "gpt-4o" });
    });

    mocks.useEvaluatorTraceSample.mockReturnValue({
      sourceObject: null,
      cutoff: false,
      isPending: false,
      unavailableReason: "too_large",
      error: null,
    });
    const { result, rerender } = renderHook(
      () => useEvaluatorTestAvailability("project-1"),
      { wrapper },
    );
    expect(result.current).toBe(
      "This trace transcript is too large to evaluate.",
    );

    mocks.useEvaluatorTraceSample.mockReturnValue({
      sourceObject: null,
      cutoff: false,
      isPending: false,
      unavailableReason: "no_messages",
      error: null,
    });
    rerender();
    expect(result.current).toBe("This trace has no messages to evaluate.");
  });
});
