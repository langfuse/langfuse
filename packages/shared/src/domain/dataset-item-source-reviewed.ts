/**
 * Empty expected output is not a trusted reference. Clearing a confirmed value
 * returns the item to the unscored state.
 */
export function isClearedExpectedOutput(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === "string" && value.trim() === "";
}

/**
 * Creates default to reviewed when the caller omitted the flag, which keeps
 * API, CSV, and manual entry trusted. Trace prefill and observation batch-add
 * pass `sourceReviewed: false` explicitly.
 */
export function resolveCreateSourceReviewed(params: {
  expectedOutput?: unknown;
  sourceReviewed?: boolean;
}): boolean {
  if (isClearedExpectedOutput(params.expectedOutput)) return false;
  return params.sourceReviewed ?? true;
}

/**
 * Updates preserve the stored flag unless the caller sends a new expected
 * output or an explicit review state. Clearing always resets to unreviewed.
 */
export function resolveUpdateSourceReviewed(params: {
  existingSourceReviewed: boolean;
  existingExpectedOutput: unknown;
  incomingExpectedOutput?: unknown;
  incomingSourceReviewed?: boolean;
}): boolean {
  const mergedExpectedOutput =
    params.incomingExpectedOutput !== undefined
      ? params.incomingExpectedOutput
      : params.existingExpectedOutput;

  if (isClearedExpectedOutput(mergedExpectedOutput)) return false;
  if (params.incomingSourceReviewed !== undefined) {
    return params.incomingSourceReviewed;
  }
  if (params.incomingExpectedOutput !== undefined) return true;
  return params.existingSourceReviewed;
}
