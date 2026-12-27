export function isTooLargeQueryError(
  error: unknown,
  options?: { requireSizeMessage?: boolean },
): boolean {
  if (!error || typeof error !== "object") return false;
  const data = "data" in error ? error.data : undefined;
  if (!data || typeof data !== "object") return false;
  const code = "code" in data ? data.code : undefined;
  const httpStatus = "httpStatus" in data ? data.httpStatus : undefined;
  if (code === "PAYLOAD_TOO_LARGE" || httpStatus === 413) return true;
  if (code !== "UNPROCESSABLE_CONTENT" && httpStatus !== 422) return false;
  if (!options?.requireSizeMessage) return true;
  const message =
    "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  return message.toLowerCase().includes("too large");
}
