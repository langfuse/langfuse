export function isReportBlockObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
