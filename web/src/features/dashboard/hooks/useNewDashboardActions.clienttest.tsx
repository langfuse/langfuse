import { TRPCClientError } from "@trpc/client";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useNewDashboardActions } from "./useNewDashboardActions";

type MutationOptions = {
  onSuccess?: (data: { id: string }) => void;
  onError?: (error: unknown) => void;
};

type CallOptions = {
  onSuccess?: () => void;
};

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  capture: vi.fn(),
  invalidateAll: vi.fn(),
  invalidateList: vi.fn(),
  setDashboardData: vi.fn(),
  reportTrpcErrorWithoutToast: vi.fn(),
  showSuccessToast: vi.fn(),
  showErrorToast: vi.fn(),
  createMutationOpts: null as MutationOptions | null,
  cloneMutationOpts: null as MutationOptions | null,
  createMutate: vi.fn(),
  cloneMutate: vi.fn(),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { name: "Ada" } } }),
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => mocks.capture,
}));

vi.mock("@/src/features/notifications/showSuccessToast", () => ({
  showSuccessToast: mocks.showSuccessToast,
}));

vi.mock("@/src/features/notifications/showErrorToast", () => ({
  showErrorToast: mocks.showErrorToast,
}));

vi.mock("@/src/utils/api", () => ({
  reportTrpcErrorWithoutToast: mocks.reportTrpcErrorWithoutToast,
  api: {
    useUtils: () => ({
      dashboard: {
        invalidate: mocks.invalidateAll,
        allDashboards: { invalidate: mocks.invalidateList },
        getDashboard: { setData: mocks.setDashboardData },
        createDashboard: { isMutating: () => 0 },
        cloneDashboard: { isMutating: () => 0 },
      },
    }),
    dashboard: {
      createDashboard: {
        useMutation: (opts: MutationOptions) => {
          mocks.createMutationOpts = opts;
          return {
            isPending: false,
            isSuccess: false,
            mutate: mocks.createMutate,
          };
        },
      },
      cloneDashboard: {
        useMutation: (opts: MutationOptions) => {
          mocks.cloneMutationOpts = opts;
          return {
            isPending: false,
            isSuccess: false,
            mutate: mocks.cloneMutate,
          };
        },
      },
    },
  },
}));

describe("useNewDashboardActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createMutationOpts = null;
    mocks.cloneMutationOpts = null;
  });

  it("navigates on create success without showing a toast", () => {
    const onCreated = vi.fn();
    mocks.createMutate.mockImplementation(
      (_input: unknown, callOpts?: CallOptions) => {
        mocks.createMutationOpts?.onSuccess?.({ id: "dash-123" });
        callOpts?.onSuccess?.();
      },
    );

    const { result } = renderHook(() => useNewDashboardActions("proj-1"));

    act(() => {
      result.current.createBlank(onCreated);
    });

    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith(
      "/project/proj-1/dashboards/dash-123",
    );
    expect(mocks.showSuccessToast).not.toHaveBeenCalled();
    expect(mocks.showErrorToast).not.toHaveBeenCalled();
    expect(result.current.error).toBeNull();
  });

  it("exposes inline error and reports without toast when creation fails", () => {
    const serverError = TRPCClientError.from({
      error: {
        code: -32603,
        message: "Internal database failure",
        data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
      },
    });
    mocks.createMutate.mockImplementation(() => {
      mocks.createMutationOpts?.onError?.(serverError);
    });

    const { result } = renderHook(() => useNewDashboardActions("proj-1"));

    act(() => {
      result.current.createBlank(vi.fn());
    });

    expect(result.current.error).toBe(
      "Couldn't create dashboard. Please try again.",
    );
    expect(mocks.reportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      serverError,
      "dashboards",
    );
    expect(mocks.showErrorToast).not.toHaveBeenCalled();
    expect(mocks.showSuccessToast).not.toHaveBeenCalled();

    act(() => {
      result.current.clearError();
    });
    expect(result.current.error).toBeNull();
  });

  it("exposes inline error and avoids toasts when cloning from template fails", () => {
    const forbiddenError = TRPCClientError.from({
      error: {
        code: -32003,
        message: "Forbidden",
        data: { code: "FORBIDDEN", httpStatus: 403 },
      },
    });
    mocks.cloneMutate.mockImplementation(() => {
      mocks.cloneMutationOpts?.onError?.(forbiddenError);
    });

    const { result } = renderHook(() => useNewDashboardActions("proj-1"));

    act(() => {
      result.current.createFromTemplate("tmpl-1", vi.fn());
    });

    expect(result.current.error).toBe(
      "You don't have permission to perform this action.",
    );
    expect(mocks.reportTrpcErrorWithoutToast).toHaveBeenCalledWith(
      forbiddenError,
      "dashboards",
    );
    expect(mocks.showErrorToast).not.toHaveBeenCalled();
  });
});
