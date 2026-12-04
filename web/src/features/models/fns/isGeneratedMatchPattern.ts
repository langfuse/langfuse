import { matchPatternFor } from "@/src/features/models/fns/matchPatternFor";

/**
 * Whether `pattern` is the one generated for `modelName`. Also accepts the
 * unescaped `(?i)^(name)$` form, so stored patterns of that shape keep
 * following the name in the form.
 */
export const isGeneratedMatchPattern = (pattern: string, modelName: string) =>
  pattern === matchPatternFor(modelName) || pattern === `(?i)^(${modelName})$`;
