import { act, renderHook } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRemoteExperimentTrigger } from "@/src/features/experiments/hooks/useRemoteExperimentTrigger";

type MutationOptions = {
  onSuccess?: (data: {
    success: boolean;
    skipped?: boolean;
    error?: string;
  }) => void;
  onError?: (error: unknown) => void;
};

const {
  mockByIdQuery,
  mockTriggerMutate,
  mockReportTrpcErrorWithoutToast,
  mockShowSuccessToast,
  mockShowErrorToast,
  capturedMutationOptions,
} = vi.hoisted(() => ({
  mockByIdQuery: vi.fn(),
  mockTriggerMutate: vi.fn(),
  mockReportTrpcErrorWithoutToast: vi.fn(),
  mockShowSuccessToast: vi.fn(),
  mockShowErrorToast: vi.fn(),
  capturedMutationOptions: {
    current: undefined as MutationOptions | undefined,
  },
}));

vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: (...args: unknown[]) => mockShowSuccessToast(...args),
}));

vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: (...args: unknown[]) => mockShowErrorToast(...args),
}));

vi.mock("@/src/utils/api", () => ({
  reportTrpcErrorWithoutToast: (...args: unknown[]) =>
    mockReportTrpcErrorWithoutToast(...args),
  api: {
    datasets: {
      byId: {
        useQuery: (input: unknown, options: unknown) =>
          mockByIdQuery(input, options),
      },
      triggerRemoteExperiment: {
        useMutation: (options?: MutationOptions) => {
          capturedMutationOptions.current = options;
          return {
            mutate: mockTriggerMutate,
            isPending: false,
          };
        },
      },
    },
  },
}));

const makeTrpcError = (message: string, code: string, httpStatus: number) =>
  new TRPCClientError(message, {
    result: {
      error: {
        code: -32000,
        message,
        data: { code, httpStatus, path: "datasets.triggerRemoteExperiment" },
      },
    },
  });

describe("useRemoteExperimentTrigger", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedMutationOptions.current = undefined;
    mockByIdQuery.mockReturnValue({ data: { name: "Eval dataset" } });
  });

  it("keeps webhook HTTP errors inline without toasting and clears them on retry success", () => {
    const onSuccess = vi.fn();
    const { result } = renderHook(() =>
      useRemoteExperimentTrigger({
        projectId: "proj-1",
        datasetId: "ds-1",
        onSuccess,
      }),
    );

    expect(mockByIdQuery).toHaveBeenCalledWith(
      { projectId: "proj-1", datasetId: "ds-1" },
      expect.objectContaining({ meta: { silentAllErrors: true } }),
    );

    act(() => {
      result.current.trigger('{"a":1}');
    });
    expect(mockTriggerMutate).toHaveBeenCalledWith({
      projectId: "proj-1",
      datasetId: "ds-1",
      payload: '{"a":1}',
    });

    act(() => {
      capturedMutationOptions.current?.onSuccess?.({
        success: false,
        error: "Remote server returned error (405)",
      });
    });

    expect(result.current.feedback).toEqual({
      kind: "error",
      message: "Your webhook returned 405",
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockShowSuccessToast).not.toHaveBeenCalled();

    act(() => {
      result.current.trigger('{"a":1}');
      capturedMutationOptions.current?.onSuccess?.({ success: true });
    });

    expect(result.current.feedback).toEqual({ kind: "idle" });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(mockShowSuccessToast).not.toHaveBeenCalled();
  });

  it("surfaces disabled trigger and tRPC failures inline and reports tRPC errors without a toast", () => {
    const { result } = renderHook(() =>
      useRemoteExperimentTrigger({
        projectId: "proj-1",
        datasetId: "ds-1",
      }),
    );

    act(() => {
      capturedMutationOptions.current?.onSuccess?.({
        success: true,
        skipped: true,
      });
    });
    expect(result.current.feedback).toEqual({
      kind: "disabled",
      message:
        "Remote trigger is disabled. Enable it in webhook settings to run remote experiments.",
    });

    const forbidden = makeTrpcError("Forbidden", "FORBIDDEN", 403);
    act(() => {
      capturedMutationOptions.current?.onError?.(forbidden);
    });
    expect(mockReportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      forbidden,
      "experiments",
    );
    expect(result.current.feedback).toEqual({
      kind: "error",
      message: "You don't have permission to run remote experiments",
    });

    act(() => {
      capturedMutationOptions.current?.onSuccess?.({ success: true });
    });
    expect(result.current.feedback).toEqual({ kind: "started" });
    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockShowSuccessToast).not.toHaveBeenCalled();
  });
});
