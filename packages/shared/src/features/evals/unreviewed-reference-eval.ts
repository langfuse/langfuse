const EXPECTED_OUTPUT_COLUMN_IDS = new Set([
  "experimentItemExpectedOutput",
  "experiment_item_expected_output",
  "expected_output",
  "expectedOutput",
]);

export function mappingUsesExpectedOutput(variableMapping: unknown): boolean {
  if (!Array.isArray(variableMapping) || variableMapping.length === 0) {
    // Code evaluators use a managed mapping that always includes expected
    // output. An empty or missing mapping is treated as reference-dependent.
    return true;
  }

  return variableMapping.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const selectedColumnId = (entry as { selectedColumnId?: unknown })
      .selectedColumnId;
    return (
      typeof selectedColumnId === "string" &&
      EXPECTED_OUTPUT_COLUMN_IDS.has(selectedColumnId)
    );
  });
}

/**
 * Unreviewed experiment references must not score. Evals that never read
 * expected output still run.
 */
export function shouldSkipUnreviewedReferenceEval(params: {
  sourceReviewed: boolean | null | undefined;
  experimentItemId: string | null | undefined;
  variableMapping: unknown;
}): boolean {
  if (!params.experimentItemId) return false;
  if (params.sourceReviewed !== false) return false;
  return mappingUsesExpectedOutput(params.variableMapping);
}
