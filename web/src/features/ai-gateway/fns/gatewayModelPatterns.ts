/* eslint-disable @repo/export-rules */
import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";

/**
 * The pattern for typed text: wrapped in `*` unless it already names a
 * connection, virtual model, or uses a wildcard, keeping a leading `-`. Null for blank text.
 */
export function toTypedGatewayModelPattern(text: string) {
  return toTypedGatewayPattern(text);
}

/** Whether a pattern excludes models instead of including them. */
export function isGatewayModelExcludePattern(pattern: string) {
  return isGatewayExcludePattern(pattern);
}

/** A sentence describing what a pattern does, e.g. "Exclude all models from the openai connection". */
export function describeGatewayModelPattern(pattern: string) {
  return describeGatewayPattern(pattern, {
    itemPlural: "models",
    sourceSingular: "connection",
    supportVirtualModels: true,
  });
}

/**
 * Whether a gateway key's model patterns allow a `connection:model` slug.
 * `*` matches any characters; a leading `-` excludes. Matching ignores case.
 * Without include patterns, every model not excluded is allowed. Null allows
 * every model.
 */
export function matchesGatewayModelPatterns(
  patterns: readonly string[] | null,
  modelSlug: string,
) {
  return matchesGatewayPatterns(patterns, modelSlug);
}
