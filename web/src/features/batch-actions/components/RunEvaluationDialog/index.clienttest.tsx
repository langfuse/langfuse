import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { createStore } from "zustand/vanilla";
import { vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { RunEvaluationDialog } from "./index";

const {
  submit,
  submitted,
  mockShowErrorToast,
  mockShowSuccessToast,
  mockReportTrpcErrorWithoutToast,
  capturedOnError,
} = vi.hoisted(() => ({
  submit: vi.fn<() => Promise<{ id: string }>>(),
  submitted: vi.fn(),
  mockShowErrorToast: vi.fn(),
  mockShowSuccessToast: vi.fn(),
  mockReportTrpcErrorWithoutToast: vi.fn(),
  capturedOnError: {
    current: undefined as ((error: unknown) => void) | undefined,
  },
}));
vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: {},
  reportTrpcErrorWithoutToast: (...args: unknown[]) =>
    mockReportTrpcErrorWithoutToast(...args),
  api: {
    v4Transition: {
      forceV3Experience: {
        useQuery: () => ({ data: true, isPending: false }),
      },
    },
    evalsV2: {
      options: {
        useQuery: () => ({
          data: [
            {
              id: "evaluator",
              name: "Accuracy",
              type: "LLM",
              blockedAt: null,
              latestVersion: { variableMapping: [], prompt: "Rate the answer" },
            },
          ],
        }),
      },
    },
    events: { batchIO: { useQuery: () => ({ data: undefined }) } },
    batchAction: {
      runEvaluation: {
        create: {
          useMutation: (options?: { onError?: (error: unknown) => void }) => {
            capturedOnError.current = options?.onError;
            return {
              mutateAsync: async (...args: Parameters<typeof submit>) => {
                try {
                  return await submit(...args);
                } catch (error) {
                  options?.onError?.(error);
                  throw error;
                }
              },
              isPending: false,
            };
          },
        },
      },
    },
  },
}));
vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: (...args: unknown[]) => mockShowErrorToast(...args),
}));
vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: (...args: unknown[]) => mockShowSuccessToast(...args),
}));
vi.mock("@/src/features/evals/v2/hooks/useEvalCapture", () => ({
  useEvalCapture: () => vi.fn(),
}));
vi.mock(
  "@/src/features/evals/v2/fns/evaluatorTesting/buildSelectedSampleObject",
  () => ({
    buildSelectedSampleObject: () => null,
    createRuleSetupStore: () => createStore(() => ({ assignments: [] })),
  }),
);
vi.mock("@/src/features/evals/v2/stores/createRuleSetupStore", () => ({
  buildSelectedSampleObject: () => null,
  createRuleSetupStore: () => createStore(() => ({ assignments: [] })),
  findUnreadableAssignments: () => [],
}));
vi.mock("./EvaluatorMappingStep", () => ({
  EvaluatorMappingStep: () => <div />,
}));
vi.mock("./EvaluatorSelectionStep", () => ({
  EvaluatorSelectionStep: ({
    onToggleEvaluator,
  }: {
    onToggleEvaluator: (id: string) => void;
  }) => (
    <button onClick={() => onToggleEvaluator("evaluator")}>
      Select Accuracy
    </button>
  ),
}));
vi.mock("./ConfirmationStep", () => ({
  ConfirmationStep: () => <p>Confirm evaluation</p>,
}));

function SelectionHarness() {
  const [open, setOpen] = useState(true);
  const [selectedIds, setSelectedIds] = useState(["first", "second"]);
  const props = {
    projectId: "project",
    selectedObservationIds: selectedIds,
    query: { filter: [], orderBy: null },
    selectAll: false,
    totalCount: 10,
    onClose: () => setOpen(false),
    onSuccess: (summary?: unknown) => {
      submitted(summary);
      setSelectedIds([]);
    },
  };
  return (
    <LayerProvider>
      <p>{selectedIds.length} rows selected</p>
      {open && <RunEvaluationDialog {...props} />}
    </LayerProvider>
  );
}

describe("Run evaluation lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnError.current = undefined;
    submit.mockResolvedValue({ id: "batch-action" });
  });

  it("dismisses without changing the selected rows", () => {
    render(<SelectionHarness />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("2 rows selected")).toBeInTheDocument();
    expect(submitted).not.toHaveBeenCalled();
  });

  it("shows failure inline without a toast, retains selection, and passes queued summary on retry without a toast", async () => {
    submit.mockRejectedValueOnce(new Error("Temporarily unavailable"));
    render(<SelectionHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Select Accuracy" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue with/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run Evaluation" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Temporarily unavailable",
    );
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockReportTrpcErrorWithoutToast).toHaveBeenCalledTimes(1);
    expect(screen.getByText("2 rows selected")).toBeInTheDocument();
    expect(screen.getByText("Confirm evaluation")).toBeInTheDocument();
    expect(submitted).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Run Evaluation" }));
    await waitFor(() => expect(submitted).toHaveBeenCalledTimes(1));
    expect(submitted).toHaveBeenCalledWith({
      itemCount: 2,
      evaluatorCount: 1,
      sourceTable: "events",
    });
    expect(mockShowSuccessToast).not.toHaveBeenCalled();
    expect(screen.getByText("0 rows selected")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
