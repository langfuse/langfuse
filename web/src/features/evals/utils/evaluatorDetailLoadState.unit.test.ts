import { describe, expect, it } from "vitest";
import { resolveEvaluatorDetailLoadState } from "./evaluatorDetailLoadState";

describe("resolveEvaluatorDetailLoadState", () => {
  it("returns full-page error kinds only when initial load fails without data", () => {
    expect(
      resolveEvaluatorDetailLoadState({
        isPending: false,
        isError: true,
        hasData: false,
        isMissingEntity: true,
        error: { data: { httpStatus: 404, code: "NOT_FOUND" } },
      }),
    ).toEqual({ kind: "error", errorKind: "not_found" });

    expect(
      resolveEvaluatorDetailLoadState({
        isPending: false,
        isError: true,
        hasData: false,
        isMissingEntity: true,
        error: { data: { httpStatus: 403, code: "FORBIDDEN" } },
      }),
    ).toEqual({ kind: "error", errorKind: "access_denied" });

    expect(
      resolveEvaluatorDetailLoadState({
        isPending: false,
        isError: true,
        hasData: false,
        isMissingEntity: true,
        error: { data: { httpStatus: 500, code: "INTERNAL_SERVER_ERROR" } },
      }),
    ).toEqual({ kind: "error", errorKind: "load_error" });
  });

  it("keeps the editor ready with an inline refreshError when a background refetch fails", () => {
    expect(
      resolveEvaluatorDetailLoadState({
        isPending: false,
        isError: true,
        hasData: true,
        isMissingEntity: false,
        error: { data: { httpStatus: 503, code: "INTERNAL_SERVER_ERROR" } },
      }),
    ).toEqual({
      kind: "ready",
      refreshError: {
        title: "Couldn't refresh evaluator",
        message:
          "Something went wrong while refreshing this evaluator. Your current view is still open.",
      },
    });

    expect(
      resolveEvaluatorDetailLoadState({
        isPending: false,
        isError: true,
        hasData: true,
        isMissingEntity: false,
        error: { data: { httpStatus: 404, code: "NOT_FOUND" } },
      }),
    ).toEqual({
      kind: "ready",
      refreshError: {
        title: "Evaluator no longer available",
        message:
          "This evaluator was deleted or can no longer be found. Copy any unsaved changes before leaving this page.",
      },
    });
  });

  it("returns not_found when data loads without a displayable evaluator entity", () => {
    expect(
      resolveEvaluatorDetailLoadState({
        isPending: false,
        isError: false,
        hasData: true,
        isMissingEntity: true,
        error: null,
      }),
    ).toEqual({ kind: "not_found" });
  });
});
