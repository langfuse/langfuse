// Characters with a special meaning in Postgres (and JS) regular expressions.
const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The exact, case-insensitive Postgres pattern for one model name. */
export const matchPatternFor = (modelName: string) =>
  `(?i)^(${escapeRegex(modelName)})$`;
