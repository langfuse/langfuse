import { act, renderHook } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { BatchExportFileFormat, BatchExportTableName } from "@langfuse/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EXPORT_CONFIRMATION_DURATION_MS,
  formatBatchExportError,
  useBatchExportAction,
} from "@/src/features/batch-exports/hooks/useBatchExportAction";

type MutationOptions = {
  onSuccess?: (data: unknown, variables: { projectId: string }) => void;
  onError?: (error: unknown, variables: { projectId: string }) => void;
};

const {
  mockRowLimitsQuery,
  mockCreateMutate,
  mockReportTrpcErrorWithoutToast,
  mockShowSuccessToast,
  mockShowErrorToast,
  mockDisabledReason,
  capturedMutationOptions,
} = vi.hoisted(() => ({
  mockRowLimitsQuery: vi.fn(),
  mockCreateMutate: vi.fn(),
  mockReportTrpcErrorWithoutToast: vi.fn(),
  mockShowSuccessToast: vi.fn(),
  mockShowErrorToast: vi.fn(),
  mockDisabledReason: vi.fn<() => string | undefined>(),
  capturedMutationOptions: {
    current: undefined as MutationOptions | undefined,
  },
}));

vi.mock("@/src/features/batch-exports/useBatchExportDisabledReason", () => ({
  useBatchExportDisabledReason: () => mockDisabledReason(),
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
    batchExport: {
      rowLimits: {
        useQuery: (input: unknown, options: unknown) =>
          mockRowLimitsQuery(input, options),
      },
      create: {
        useMutation: (options?: MutationOptions) => {
          capturedMutationOptions.current = options;
          return {
            mutate: mockCreateMutate,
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
        data: { code, httpStatus, path: "batchExport.create" },
      },
    },
  });

const defaultParams = {
  projectId: "proj-1",
  tableName: BatchExportTableName.Traces,
  orderByState: { column: "timestamp", order: "DESC" as const },
  filterState: [],
};

describe("formatBatchExportError", () => {
  it("maps 409 conflicts to plain copy with the conflict flag", () => {
    const error = makeTrpcError(
      "Your export started at 2026-12-17 08:40 UTC is still running. Wait for it to finish or cancel it under Settings > Exports.",
      "CONFLICT",
      409,
    );

    expect(formatBatchExportError(error)).toEqual({
      message: "An export is already running",
      isConflict: true,
    });
  });

  it("maps unexpected server errors to plain copy without raw tRPC titles", () => {
    const error = makeTrpcError(
      "Creating export job failed.",
      "INTERNAL_SERVER_ERROR",
      500,
    );

    expect(formatBatchExportError(error)).toEqual({
      message: "Couldn't start export",
      isConflict: false,
    });
  });
});

describe("useBatchExportAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    capturedMutationOptions.current = undefined;
    mockDisabledReason.mockReturnValue(undefined);
    mockRowLimitsQuery.mockReturnValue({
      data: { options: [10_000, 100_000], defaultRowLimit: 100_000 },
      isPending: false,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("silences secondary rowLimits query errors and shows inline queued confirmation without a toast", () => {
    const { result } = renderHook(() => useBatchExportAction(defaultParams));

    expect(mockRowLimitsQuery).toHaveBeenCalledWith(
      { projectId: "proj-1" },
      expect.objectContaining({
        enabled: true,
        meta: { silentAllErrors: true },
      }),
    );

    act(() => {
      result.current.onExport(BatchExportFileFormat.CSV);
    });
    expect(result.current.feedback).toEqual({ kind: "pending" });

    act(() => {
      capturedMutationOptions.current?.onSuccess?.(undefined, {
        projectId: "proj-1",
      });
    });

    expect(mockShowSuccessToast).not.toHaveBeenCalled();
    expect(result.current.feedback).toEqual({
      kind: "queued",
      exportsHref: "/project/proj-1/settings/exports",
    });

    act(() => {
      vi.advanceTimersByTime(EXPORT_CONFIRMATION_DURATION_MS);
    });
    expect(result.current.feedback).toEqual({ kind: "idle" });
  });

  it("shows 409 conflicts inline with the exports link, no toast, and no Sentry report", () => {
    const { result } = renderHook(() => useBatchExportAction(defaultParams));
    const conflictError = makeTrpcError(
      "Your export is still running.",
      "CONFLICT",
      409,
    );

    act(() => {
      capturedMutationOptions.current?.onError?.(conflictError, {
        projectId: "proj-1",
      });
    });

    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockReportTrpcErrorWithoutToast).not.toHaveBeenCalled();
    expect(result.current.feedback).toEqual({
      kind: "error",
      message: "An export is already running",
      exportsHref: "/project/proj-1/settings/exports",
    });

    act(() => {
      result.current.onDismissFeedback();
    });
    expect(result.current.feedback).toEqual({ kind: "idle" });
  });

  it("shows unexpected errors inline without a toast and reports them to Sentry", () => {
    const { result } = renderHook(() => useBatchExportAction(defaultParams));
    const serverError = makeTrpcError(
      "Creating export job failed.",
      "INTERNAL_SERVER_ERROR",
      500,
    );

    act(() => {
      capturedMutationOptions.current?.onError?.(serverError, {
        projectId: "proj-1",
      });
    });

    expect(mockShowErrorToast).not.toHaveBeenCalled();
    expect(mockReportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      serverError,
      "batch-exports",
    );
    expect(result.current.feedback).toEqual({
      kind: "error",
      message: "Couldn't start export",
      exportsHref: undefined,
    });
  });

  it("falls back to a toast if the button unmounts before the response arrives", () => {
    const { unmount } = renderHook(() => useBatchExportAction(defaultParams));

    unmount();

    act(() => {
      capturedMutationOptions.current?.onSuccess?.(undefined, {
        projectId: "proj-1",
      });
    });

    expect(mockShowSuccessToast).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "export.queue",
        title: "Export queued",
        link: {
          href: "/project/proj-1/settings/exports",
          text: "View exports",
        },
      }),
    );

    const conflictError = makeTrpcError(
      "Your export is still running.",
      "CONFLICT",
      409,
    );
    act(() => {
      capturedMutationOptions.current?.onError?.(conflictError, {
        projectId: "proj-1",
      });
    });

    expect(mockShowErrorToast).toHaveBeenCalledWith(
      "An export is already running",
      "Wait for it to finish or cancel it under Settings > Exports.",
      expect.objectContaining({ operation: "batchExport.create" }),
      "WARNING",
    );
  });
});
