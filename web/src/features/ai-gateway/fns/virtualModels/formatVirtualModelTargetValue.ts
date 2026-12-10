const TARGET_SEPARATOR = "\0";

/** Encodes a `(connectionId, model)` pair into a single select option value. */
export function formatVirtualModelTargetValue(
  connectionId: string,
  model: string,
) {
  return `${connectionId}${TARGET_SEPARATOR}${model}`;
}
