export type EvaluatorLoadErrorLike = {
  data?: {
    httpStatus?: number | null;
    code?: string | null;
  } | null;
};

export type EvaluatorLoadErrorKind =
  | "access_denied"
  | "not_found"
  | "load_error";

export type EvaluatorRefreshError = {
  title: string;
  message: string;
};

type EvaluatorDetailLoadState =
  | { kind: "loading" }
  | { kind: "error"; errorKind: EvaluatorLoadErrorKind }
  | { kind: "not_found" }
  | { kind: "ready"; refreshError: EvaluatorRefreshError | null };

export function getEvaluatorLoadErrorKind(
  error: EvaluatorLoadErrorLike | null | undefined,
): EvaluatorLoadErrorKind {
  const httpStatus = error?.data?.httpStatus;
  const code = error?.data?.code;

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    code === "UNAUTHORIZED" ||
    code === "FORBIDDEN"
  ) {
    return "access_denied";
  }

  if (httpStatus === 404 || code === "NOT_FOUND") {
    return "not_found";
  }

  return "load_error";
}

function getEvaluatorRefreshError(
  error: EvaluatorLoadErrorLike | null | undefined,
): EvaluatorRefreshError {
  const kind = getEvaluatorLoadErrorKind(error);

  if (kind === "not_found") {
    return {
      title: "Evaluator no longer available",
      message:
        "This evaluator was deleted or can no longer be found. Copy any unsaved changes before leaving this page.",
    };
  }

  if (kind === "access_denied") {
    return {
      title: "Couldn't refresh evaluator",
      message:
        "Your session expired or you no longer have access to this evaluator. Copy any unsaved changes before reloading.",
    };
  }

  return {
    title: "Couldn't refresh evaluator",
    message:
      "Something went wrong while refreshing this evaluator. Your current view is still open.",
  };
}

export function resolveEvaluatorDetailLoadState({
  isPending,
  isError,
  hasData,
  isMissingEntity,
  error,
}: {
  isPending: boolean;
  isError: boolean;
  hasData: boolean;
  isMissingEntity: boolean;
  error: EvaluatorLoadErrorLike | null | undefined;
}): EvaluatorDetailLoadState {
  if (isPending) {
    return { kind: "loading" };
  }

  if (isError && !hasData) {
    return { kind: "error", errorKind: getEvaluatorLoadErrorKind(error) };
  }

  if (!hasData || isMissingEntity) {
    return { kind: "not_found" };
  }

  return {
    kind: "ready",
    refreshError: isError ? getEvaluatorRefreshError(error) : null,
  };
}
