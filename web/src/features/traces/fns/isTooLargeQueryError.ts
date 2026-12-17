export function isTooLargeQueryError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const data = "data" in error ? error.data : undefined;
  if (!data || typeof data !== "object") return false;
  const code = "code" in data ? data.code : undefined;
  const httpStatus = "httpStatus" in data ? data.httpStatus : undefined;
  return (
    code === "UNPROCESSABLE_CONTENT" ||
    code === "PAYLOAD_TOO_LARGE" ||
    httpStatus === 422 ||
    httpStatus === 413
  );
}
