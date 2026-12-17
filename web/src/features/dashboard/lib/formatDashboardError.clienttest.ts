import { TRPCClientError } from "@trpc/client";
import { RESOURCE_LIMIT_ERROR_MESSAGE } from "@langfuse/shared";
import { describe, expect, it } from "vitest";
import {
  formatDashboardActionError,
  formatDashboardQueryError,
  isTrpcAccessError,
  isTrpcNotFoundError,
} from "./formatDashboardError";

const makeTrpcError = (
  message: string,
  data: { code?: string; httpStatus?: number; zodError?: unknown },
) =>
  TRPCClientError.from({
    error: {
      code: -32603,
      message,
      data,
    },
  });

describe("formatDashboardError", () => {
  it("detects not-found and access errors from tRPC code or HTTP status", () => {
    const notFound = makeTrpcError("Dashboard not found", {
      code: "NOT_FOUND",
      httpStatus: 404,
    });
    const forbidden = makeTrpcError("Forbidden", {
      code: "FORBIDDEN",
      httpStatus: 403,
    });
    const unauthorized = makeTrpcError("Unauthorized", {
      code: "UNAUTHORIZED",
      httpStatus: 401,
    });
    const serverError = makeTrpcError("Internal Server Error", {
      code: "INTERNAL_SERVER_ERROR",
      httpStatus: 500,
    });

    expect(isTrpcNotFoundError(notFound)).toBe(true);
    expect(isTrpcNotFoundError(serverError)).toBe(false);
    expect(isTrpcAccessError(forbidden)).toBe(true);
    expect(isTrpcAccessError(unauthorized)).toBe(true);
    expect(isTrpcAccessError(notFound)).toBe(false);
  });

  it("formats known client errors cleanly and hides raw 5xx server internals", () => {
    const fallback = "Couldn't create dashboard. Please try again.";

    expect(
      formatDashboardActionError(
        makeTrpcError("Forbidden", { code: "FORBIDDEN", httpStatus: 403 }),
        fallback,
      ),
    ).toBe("You don't have permission to perform this action.");

    expect(
      formatDashboardActionError(
        makeTrpcError("Dashboard not found", {
          code: "NOT_FOUND",
          httpStatus: 404,
        }),
        fallback,
      ),
    ).toBe("This dashboard no longer exists.");

    expect(
      formatDashboardActionError(
        makeTrpcError("Dashboard name already exists", {
          code: "BAD_REQUEST",
          httpStatus: 400,
        }),
        fallback,
      ),
    ).toBe("Dashboard name already exists");

    expect(
      formatDashboardActionError(
        makeTrpcError("Bad Request", { code: "BAD_REQUEST", httpStatus: 400 }),
        fallback,
      ),
    ).toBe(fallback);

    expect(
      formatDashboardActionError(
        makeTrpcError("ClickHouse connection refused: 10.0.0.1", {
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
        }),
        fallback,
      ),
    ).toBe(fallback);
  });

  it("preserves actionable query guidance for 422 resource limits and hides 5xx internals", () => {
    expect(
      formatDashboardQueryError(
        makeTrpcError(RESOURCE_LIMIT_ERROR_MESSAGE, {
          code: "UNPROCESSABLE_CONTENT",
          httpStatus: 422,
        }),
      ),
    ).toBe(RESOURCE_LIMIT_ERROR_MESSAGE);

    expect(formatDashboardQueryError(RESOURCE_LIMIT_ERROR_MESSAGE)).toBe(
      RESOURCE_LIMIT_ERROR_MESSAGE,
    );

    const resultSizeMessage =
      "The query result is too large. Try a shorter date range or add more specific filters.";
    expect(formatDashboardQueryError(resultSizeMessage)).toBe(
      resultSizeMessage,
    );

    expect(
      formatDashboardQueryError("Clear the Agent filter to view this widget."),
    ).toBe("Clear the Agent filter to view this widget.");

    expect(
      formatDashboardQueryError(
        makeTrpcError("ClickHouse connection refused: 10.0.0.1", {
          code: "INTERNAL_SERVER_ERROR",
          httpStatus: 500,
        }),
      ),
    ).toBe("Please try again.");

    expect(formatDashboardQueryError("Internal server error")).toBe(
      "Please try again.",
    );
  });
});
