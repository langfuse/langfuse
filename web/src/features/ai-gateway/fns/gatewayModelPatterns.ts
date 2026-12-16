/* eslint-disable @repo/export-rules */
import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import { addGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/addGatewayPatterns";
import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";
import { matchesGatewayPatterns } from "@/src/features/ai-gateway/fns/gatewayPatterns/matchesGatewayPatterns";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";

const EXCLUDE_PREFIX = "-";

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
  const isExclude = isGatewayModelExcludePattern(pattern);
  const verb = isExclude ? "Exclude" : "Include";
  const term = isExclude ? pattern.slice(EXCLUDE_PREFIX.length) : pattern;
  return `${verb} ${describeGatewayModelPatternTerm(term)}`;
}

function describeGatewayModelPatternTerm(term: string) {
  if (term === "*") return "all models";
  const lowerTerm = term.toLowerCase();
  if (lowerTerm === `${GATEWAY_VIRTUAL_MODEL_PREFIX}*`) {
    return "all virtual models";
  }
  if (lowerTerm.startsWith(GATEWAY_VIRTUAL_MODEL_PREFIX)) {
    return term.includes("*")
      ? `virtual models matching ${term}`
      : `virtual model ${term}`;
  }
  const separator = term.indexOf(":");
  if (separator === -1) return `models matching ${term} from any connection`;
  const connection = term.slice(0, separator);
  const model = term.slice(separator + 1);
  if (connection.includes("*")) return `models matching ${term}`;
  const source = `from the ${connection} connection`;
  if (model === "*") return `all models ${source}`;
  if (model.includes("*")) return `models matching ${model} ${source}`;
  return `${model} ${source}`;
}

/** Adds the comma-separated patterns typed in the models input, skipping blanks and duplicates. */
export function addGatewayModelPatterns(
  patterns: readonly string[],
  draft: string,
) {
  return addGatewayPatterns(patterns, draft);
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
