import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useViewMutations } from "./useViewMutations";

const mocks = vi.hoisted(() => ({
  reportTrpcError: vi.fn(),
  capturedOptions: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("@/src/utils/api", () => {
  const makeMutation = (name: string) => ({
    useMutation: (options?: Record<string, unknown>) => {
      mocks.capturedOptions[name] = options ?? {};
      return { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
    },
  });

  return {
    reportTrpcError: mocks.reportTrpcError,
    api: {
      useUtils: () => ({
        TableViewPresets: {
          getByTableName: { invalidate: vi.fn() },
          getById: { invalidate: vi.fn() },
        },
      }),
      TableViewPresets: {
        create: makeMutation("create"),
        update: makeMutation("update"),
        updateName: makeMutation("updateName"),
        delete: makeMutation("delete"),
        generatePermalink: makeMutation("generatePermalink"),
      },
    },
  };
});

describe("useViewMutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.capturedOptions = {};
  });

  it("omits onError keys when no callback is passed so React Query default error handling runs", () => {
    renderHook(() =>
      useViewMutations({
        handleSetViewId: vi.fn(),
        applyViewState: vi.fn(),
      }),
    );

    for (const key of [
      "create",
      "update",
      "updateName",
      "delete",
      "generatePermalink",
    ]) {
      expect("onError" in mocks.capturedOptions[key]).toBe(false);
    }
  });

  it("suppresses toast when handled inline and falls back to toast when onError returns false", () => {
    const onError = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    renderHook(() =>
      useViewMutations({
        handleSetViewId: vi.fn(),
        applyViewState: vi.fn(),
        onError,
      }),
    );

    const err = new Error("save failed");
    const createOnError = mocks.capturedOptions.create.onError as (
      error: unknown,
    ) => void;
    createOnError(err);
    createOnError(err);

    expect(onError).toHaveBeenNthCalledWith(1, err, "create");
    expect(mocks.reportTrpcError).toHaveBeenNthCalledWith(
      1,
      err,
      "saved_views",
      { showToast: false },
    );
    expect(mocks.reportTrpcError).toHaveBeenNthCalledWith(
      2,
      err,
      "saved_views",
      { showToast: true },
    );
  });
});
