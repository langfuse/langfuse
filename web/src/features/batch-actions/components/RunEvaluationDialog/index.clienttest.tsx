import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { createStore } from "zustand/vanilla";
import { vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import {
  formatQueuedEvaluationMessage,
  QueuedEvaluationStatus,
  type QueuedEvaluationSummary,
} from "@/src/features/batch-actions/components/QueuedEvaluationStatus";
import { useExperimentLaunchStatus } from "@/src/features/experiments/hooks/useExperimentLaunchStatus";
import { RunEvaluationDialog } from "./index";

const {
  submit,
  submitted,
  mockReportTrpcErrorWithoutToast,
  capturedOnError,
  forceV3QueryState,
  previewQueryState,
} = vi.hoisted(() => ({
  submit: vi.fn<() => Promise<{ id: string }>>(),
  submitted: vi.fn(),
  mockReportTrpcErrorWithoutToast: vi.fn(),
  capturedOnError: {
    current: undefined as ((error: unknown) => void) | undefined,
  },
  forceV3QueryState: {
    data: true as boolean | undefined,
    isPending: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
  previewQueryState: {
    data: undefined as unknown[] | undefined,
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
  },
}));
vi.mock("@/src/utils/api", () => ({
  sendAsPostOption: {},
  reportTrpcErrorWithoutToast: (...args: unknown[]) =>
    mockReportTrpcErrorWithoutToast(...args),
  api: {
    v4Transition: {
      forceV3Experience: {
        useQuery: () => forceV3QueryState,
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
    events: { batchIO: { useQuery: () => previewQueryState } },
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
  const queuedEvaluation = useExperimentLaunchStatus("project");
  const props = {
    projectId: "project",
    selectedObservationIds: selectedIds,
    query: { filter: [], orderBy: null },
    selectAll: false,
    totalCount: 10,
    onClose: () => setOpen(false),
    onCloseAutoFocus: queuedEvaluation.onDialogCloseAutoFocus,
    onSuccess: (summary?: QueuedEvaluationSummary) => {
      submitted(summary);
      setSelectedIds([]);
      if (summary) {
        queuedEvaluation.markStarted({
          label: formatQueuedEvaluationMessage(summary),
        });
      }
    },
  };
  return (
    <LayerProvider>
      <p>{selectedIds.length} rows selected</p>
      {queuedEvaluation.status.kind === "started" ? (
        <QueuedEvaluationStatus
          ref={queuedEvaluation.setStatusRef}
          projectId="project"
          label={queuedEvaluation.status.label}
          onDismiss={queuedEvaluation.dismiss}
          onPauseReset={queuedEvaluation.onPauseReset}
          onResumeReset={queuedEvaluation.onResumeReset}
        />
      ) : null}
      {open && <RunEvaluationDialog {...props} />}
    </LayerProvider>
  );
}

describe("Run evaluation lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedOnError.current = undefined;
    forceV3QueryState.data = true;
    forceV3QueryState.isPending = false;
    forceV3QueryState.isError = false;
    forceV3QueryState.isFetching = false;
    previewQueryState.data = undefined;
    previewQueryState.isLoading = false;
    previewQueryState.isError = false;
    previewQueryState.isFetching = false;
    submit.mockResolvedValue({ id: "batch-action" });
  });

  it("dismisses without changing the selected rows", () => {
    render(<SelectionHarness />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("2 rows selected")).toBeInTheDocument();
    expect(submitted).not.toHaveBeenCalled();
  });

  it("shows failure inline, retains selection, and focuses queued status pill on retry", async () => {
    submit.mockRejectedValueOnce(new Error("Temporarily unavailable"));
    render(<SelectionHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Select Accuracy" }));
    fireEvent.click(screen.getByRole("button", { name: /Continue with/ }));
    fireEvent.click(screen.getByRole("button", { name: "Run Evaluation" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Temporarily unavailable",
    );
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
    expect(screen.getByText("0 rows selected")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("status")),
    );
  });

  it("renders inline error states when experience settings or sample preview fail to load", () => {
    forceV3QueryState.data = undefined;
    forceV3QueryState.isError = true;
    const { rerender } = render(<SelectionHarness />);

    expect(
      screen.getByText("Couldn't load evaluation settings"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(forceV3QueryState.refetch).toHaveBeenCalledTimes(1);

    forceV3QueryState.data = true;
    forceV3QueryState.isError = false;
    previewQueryState.isError = true;
    rerender(<SelectionHarness />);

    expect(
      screen.getByText("Couldn't load sample observation preview"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(previewQueryState.refetch).toHaveBeenCalledTimes(1);
  });
});
