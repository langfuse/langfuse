export function isReportBlockObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function findReportBlock(
  value: unknown,
  id: string,
): Record<string, unknown> | undefined {
  if (!isReportBlockObject(value)) return;
  if (value.id === id) return value;
  if (
    value.schema === "row@1" &&
    isReportBlockObject(value.props) &&
    Array.isArray(value.props.children)
  ) {
    for (const child of value.props.children) {
      const match = findReportBlock(child, id);
      if (match) return match;
    }
  }
}
