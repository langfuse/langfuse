export const PATCH_LIMITS = {
  maxBytes: 64_000,
  maxNodes: 60,
  maxConnections: 80,
  maxForEach: 10,
  maxQueries: 25,
  maxFormulaLength: 256,
  maxFilterLength: 256,
  maxList: 500,
} as const;
