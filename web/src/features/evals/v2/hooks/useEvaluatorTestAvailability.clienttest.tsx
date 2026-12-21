import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EvalTargetObject } from "@langfuse/shared";

import type { useEvaluatorSessionSample } from "@/src/features/evals/v2/hooks/useEvaluatorSessionSample";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

import { useEvaluatorTestAvailability } from "./useEvaluatorTestAvailability";

const sessionSample = vi.hoisted(() => ({
  current: null as ReturnType<typeof useEvaluatorSessionSample> | null,
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSetupSample", () => ({
  useEvaluatorSetupSample: () => ({ id: "sample" }),
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorTraceSample", () => ({
  useEvaluatorTraceSample: () => ({
    sourceObject: undefined,
    unavailableReason: null,
  }),
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorSessionSample", () => ({
  useEvaluatorSessionSample: () => sessionSample.current,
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
  const sessionWindow = { from: new Date(0), to: new Date(0) };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <EvaluatorSetupStoreProvider store={store}>
      {children}
    </EvaluatorSetupStoreProvider>
  );

  beforeEach(() => {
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
      () =>
        useEvaluatorTestAvailability({
          projectId: "project-1",
          sessionWindow,
        }),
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

  it("runs session tests once the shown session loads and explains unavailable ones", () => {
    const session = {
      sessionId: "session-1",
      timestamp: new Date("2026-01-01T00:00:00.000Z"),
    } as ReturnType<typeof useEvaluatorSessionSample>["session"];
    sessionSample.current = {
      session: null,
      sessionsPending: true,
      sourceObject: null,
      unavailableReason: null,
      error: null,
    };
    act(() => {
      store.getState().actions.setType("CODE");
      store
        .getState()
        .actions.setTargetObject(EvalTargetObject.SESSION_TRANSCRIPT);
    });
    const { result, rerender } = renderHook(
      () =>
        useEvaluatorTestAvailability({
          projectId: "project-1",
          sessionWindow,
        }),
      { wrapper },
    );

    expect(result.current).toBe("Loading sample sessions.");

    sessionSample.current = {
      session,
      sessionsPending: false,
      sourceObject: null,
      unavailableReason: "too_large",
      error: null,
    };
    rerender();
    expect(result.current).toBe("This session is too large to evaluate.");

    sessionSample.current = {
      session,
      sessionsPending: false,
      sourceObject: { threads: [] },
      unavailableReason: null,
      error: null,
    };
    rerender();
    expect(result.current).toBeNull();
  });
});
