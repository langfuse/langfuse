import { z } from "zod/v4";

import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";

const normalizeExcludeSpacing = (pattern: string) =>
  isGatewayExcludePattern(pattern) ? `-${pattern.slice(1).trim()}` : pattern;

const hasNonEmptyExclude = (pattern: string) =>
  !isGatewayExcludePattern(pattern) || pattern.slice(1).trim().length > 0;

const hasIncludePattern = (patterns: readonly string[]) =>
  patterns.some((pattern) => !isGatewayExcludePattern(pattern));

/** Builds reusable form and server Zod schemas for gateway glob + `-` exclude pattern arrays. */
export function createGatewayPatternSchemas(options: {
  singularLabel: string;
  pluralLabel: string;
  maxLength: number;
  maxCount: number;
  includeRequiredMessage: string;
}) {
  const capitalized =
    options.singularLabel.charAt(0).toUpperCase() +
    options.singularLabel.slice(1);

  const patternSchema = z
    .string()
    .trim()
    .min(1, `${capitalized} cannot be empty`)
    .max(
      options.maxLength,
      `${capitalized} must be at most ${options.maxLength} characters`,
    )
    .refine(hasNonEmptyExclude, "Exclude pattern cannot be empty")
    .transform(normalizeExcludeSpacing);

  const formSchema = z
    .array(patternSchema)
    .max(
      options.maxCount,
      `Add at most ${options.maxCount} ${options.pluralLabel}`,
    );

  const requiredIncludeFormSchema = formSchema
    .min(1, `Add at least one ${options.singularLabel}`)
    .refine(hasIncludePattern, options.includeRequiredMessage);

  const serverSchema = formSchema.transform((patterns) => [
    ...new Set(patterns),
  ]);

  const requiredIncludeServerSchema = requiredIncludeFormSchema.transform(
    (patterns) => [...new Set(patterns)],
  );

  return {
    formSchema,
    requiredIncludeFormSchema,
    serverSchema,
    requiredIncludeServerSchema,
  };
}
