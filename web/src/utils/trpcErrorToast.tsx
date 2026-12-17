import { TRPCClientError } from "@trpc/client";
import {
  showErrorToast,
  type ShowErrorToastOptions,
} from "@/src/features/notifications/showErrorToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { isTrpcNonJsonBodyError } from "@/src/utils/trpcResponseParseError";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";
import type { ToastOperation } from "@/src/features/notifications/toastAnalytics";

// Catch network level errors, e.g. by proxy rate-limiting

const httpStatusOverride: Record<number, keyof typeof errorTitleMap> = {
  429: "TOO_MANY_REQUESTS",
  524: "TIMEOUT",
};

const errorTitleMap = {
  BAD_REQUEST: "Bad Request",
  UNAUTHORIZED: "Unauthorized",
  FORBIDDEN: "Forbidden",
  NOT_FOUND: "Not Found",
  TIMEOUT: "Timeout",
  CONFLICT: "Conflict",
  PRECONDITION_FAILED: "Precondition Failed",
  PAYLOAD_TOO_LARGE: "Payload Too Large",
  METHOD_NOT_SUPPORTED: "Method Not Supported",
  UNPROCESSABLE_CONTENT: "Unprocessable Content",
  TOO_MANY_REQUESTS: "Too Many Requests",
  CLIENT_CLOSED_REQUEST: "Client Closed Request",
  INTERNAL_SERVER_ERROR: "Internal Server Error",
  SERVICE_UNAVAILABLE: "Internal Server Error",
} as const;

const getErrorTitleAndHttpCode = (error: TRPCClientError<any>) => {
  const httpStatus: number =
    typeof error.data?.httpStatus === "number" ? error.data.httpStatus : 500;

  if (
    httpStatus === 422 &&
    error.data?.errorName === "ClickHouseResourceError"
  ) {
    // `clickhouseErrorType` is only sent when the server opts in via
    // LANGFUSE_SHOW_DETAILED_CLICKHOUSE_ERRORS.
    switch (error.data?.clickhouseErrorType) {
      case "MEMORY_LIMIT":
      case "OVERCOMMIT":
        return { errorTitle: "Query ran out of memory", httpStatus };
      case "RESULT_SIZE":
        return { errorTitle: "Query result too large", httpStatus };
      case "TIMEOUT":
        return { errorTitle: "Query timed out", httpStatus };
      default:
        return { errorTitle: "Query hit a resource limit", httpStatus };
    }
  }

  if (httpStatus in httpStatusOverride) {
    return {
      errorTitle: errorTitleMap[httpStatusOverride[httpStatus]],
      httpStatus,
    };
  }

  const errorTitle =
    error.data?.code in errorTitleMap
      ? errorTitleMap[error.data?.code as keyof typeof errorTitleMap]
      : "Unexpected Error";

  return { errorTitle, httpStatus };
};

const getErrorDescription = (httpStatus: number) => {
  switch (httpStatus) {
    case 429:
      return "Rate limit hit. Please try again later.";
    case 524:
      return "Request took too long to process. Please try again later.";
    default:
      // Check if it's a 5xx server error
      if (httpStatus >= 500 && httpStatus < 600) {
        return "Internal server error. We've received an alert about this issue and will be working on fixing it. Please reach out to support if this persists.";
      }
      return "Internal error";
  }
};

const MERGED_QUERY_ERROR_TOAST_TITLE = "Some data on this page couldn't load";

const MERGED_QUERY_ERROR_TOAST_DESCRIPTION =
  "Try again, or refresh the page if this persists.";

export const getTrpcErrorToastType = (error: unknown): "WARNING" | "ERROR" => {
  if (!(error instanceof TRPCClientError)) return "ERROR";
  if (isTrpcNonJsonBodyError(error)) return "WARNING";
  const httpStatus =
    typeof error.data?.httpStatus === "number" ? error.data.httpStatus : 500;
  return httpStatus >= 500 && httpStatus < 600 ? "ERROR" : "WARNING";
};

export const trpcMergedQueryErrorToast = (
  error: unknown,
  type: "WARNING" | "ERROR",
  options: ShowErrorToastOptions,
) => {
  showErrorToast(
    MERGED_QUERY_ERROR_TOAST_TITLE,
    MERGED_QUERY_ERROR_TOAST_DESCRIPTION,
    classifyTrpcToastError(error, "query.execute"),
    type,
    undefined,
    undefined,
    "trpc",
    options,
  );
};

export const trpcErrorToast = (
  error: unknown,
  operation: ToastOperation,
  options?: ShowErrorToastOptions,
) => {
  const extraArgs = options ? ([options] as const) : ([] as const);

  if (error instanceof TRPCClientError) {
    // Non-JSON bodies (gateway HTML, empty 431, Safari's DOMException from
    // Response.json()) are transport failures. The copy stays generic — the
    // body itself is not ours and is not shown.
    if (isTrpcNonJsonBodyError(error)) {
      showErrorToast(
        "Unexpected Response",
        "The request could not be completed. Please try again or contact support if this persists.",
        classifyTrpcToastError(error, operation),
        "WARNING",
        undefined,
        undefined,
        "trpc",
        ...extraArgs,
      );
      return;
    }

    const { errorTitle, httpStatus } = getErrorTitleAndHttpCode(error);

    const path =
      typeof error.data?.path === "string" ? error.data.path : undefined;
    // OTEL trace id attached by the tRPC errorFormatter; absent when OTEL is not
    // running (self-hosted / unsampled). Surfaced so users can share it in
    // support tickets for correlation.
    const traceId =
      typeof error.data?.traceId === "string" ? error.data.traceId : undefined;
    const validationDescription = formatTrpcZodValidationDescription(error);
    const description =
      validationDescription ?? error.message ?? getErrorDescription(httpStatus);

    showErrorToast(
      validationDescription ? "Invalid input" : errorTitle,
      description,
      classifyTrpcToastError(error, operation),
      httpStatus >= 500 && httpStatus < 600 ? "ERROR" : "WARNING",
      path,
      traceId,
      "trpc",
      ...extraArgs,
    );
  } else {
    showErrorToast(
      "Unexpected Error",
      "An unexpected error occurred.",
      classifyTrpcToastError(error, operation),
      "ERROR",
      undefined,
      undefined,
      "trpc",
      ...extraArgs,
    );
  }
};
