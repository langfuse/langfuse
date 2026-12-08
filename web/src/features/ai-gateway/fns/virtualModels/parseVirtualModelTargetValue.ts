const TARGET_SEPARATOR = "\0";

/** Decodes a select option value back into `{ connectionId, model }`, or null if malformed. */
export function parseVirtualModelTargetValue(
  value: string,
): { connectionId: string; model: string } | null {
  const separatorIndex = value.indexOf(TARGET_SEPARATOR);
  if (separatorIndex <= 0) return null;
  const connectionId = value.slice(0, separatorIndex);
  const model = value.slice(separatorIndex + 1);
  if (!connectionId || !model) return null;
  return { connectionId, model };
}
