import type { ReactNode } from "react";
import { EvalTargetObject, TRANSCRIPT_EVAL_COLUMN } from "@langfuse/shared";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

import { useEvaluatorSessionSample } from "./useEvaluatorSessionSample";

const newestSession = {
  sessionId: "session-newest",
  timestamp: new Date("2026-12-20T12:00:00Z"),
};
const olderSession = {
  sessionId: "session-older",
  timestamp: new Date("2026-12-20T08:00:00Z"),
};
const message = { role: "user", parts: [{ type: "text", text: "Hi" }] };

vi.mock("@/src/utils/api", () => ({
  api: {
    evalsV2: {
      rules: {
        listMatchingSessions: {
          useQuery: (_input: unknown, options?: { enabled?: boolean }) => ({
            data:
              options?.enabled === false
                ? undefined
                : [newestSession, olderSession],
          }),
        },
      },
    },
    events: {
      transcriptBySessionId: {
        useQuery: (
          input: { sessionId: string },
          options: { enabled?: boolean },
        ) => ({
          data:
            options.enabled && input.sessionId === newestSession.sessionId
              ? {
                  transcript: {
                    threads: [{ currentTurn: { messages: [message] } }],
                  },
                  unavailableReason: null,
                }
              : undefined,
        }),
      },
    },
  },
  shouldRetryQuery: () => false,
}));

describe("useEvaluatorSessionSample", () => {
  it("previews the newest matching session before one is picked", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    store
      .getState()
      .actions.setTargetObject(EvalTargetObject.SESSION_TRANSCRIPT);

    const { result } = renderHook(
      () =>
        useEvaluatorSessionSample({
          projectId: "project-1",
          timeRange: {
            from: new Date("2026-12-20T00:00:00Z"),
            to: new Date("2026-12-21T00:00:00Z"),
          },
        }),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <EvaluatorSetupStoreProvider store={store}>
            {children}
          </EvaluatorSetupStoreProvider>
        ),
      },
    );

    expect(result.current.sourceObject).toEqual({
      [TRANSCRIPT_EVAL_COLUMN]: [{ messages: [message] }],
    });
  });
});
