import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  describeGatewayWordMatch,
  type GatewayPatternNouns,
} from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayWordMatch";

/** Describes a gateway glob/exclude pattern in plain English (e.g. "Exclude tools matching delete_* from any server"). */
export function describeGatewayPattern(
  pattern: string,
  nouns: GatewayPatternNouns,
): string {
  const isExclude = pattern.startsWith("-");
  const verb = isExclude ? "Exclude" : "Include";
  const term = isExclude ? pattern.slice(1).trim() : pattern;
  return `${verb} ${describeTerm(term, nouns)}`;
}

function describeTerm(term: string, nouns: GatewayPatternNouns): string {
  const { itemPlural, sourceSingular } = nouns;
  if (term === "*") return `all ${itemPlural}`;
  if (nouns.supportVirtualModels) {
    const lowerTerm = term.toLowerCase();
    if (lowerTerm === `${GATEWAY_VIRTUAL_MODEL_PREFIX}*`) {
      return "all virtual models";
    }
    if (lowerTerm.startsWith(GATEWAY_VIRTUAL_MODEL_PREFIX)) {
      return term.includes("*")
        ? `virtual models matching ${term}`
        : `virtual model ${term}`;
    }
  }
  const wordMatch = describeGatewayWordMatch(term, nouns);
  if (wordMatch !== null) return `${itemPlural} whose ${wordMatch}`;
  const separator = term.indexOf(":");
  if (separator === -1) {
    return term.startsWith("*") || nouns.matchItemNameOnly
      ? `${itemPlural} matching ${term} from any ${sourceSingular}`
      : `${itemPlural} whose ${sourceSingular}:name slug matches ${term}`;
  }
  const sourceName = term.slice(0, separator);
  const item = term.slice(separator + 1);
  if (sourceName === "*") {
    return item === "*"
      ? `all ${itemPlural}`
      : `${itemPlural} matching ${item} from any ${sourceSingular}`;
  }
  if (sourceName.includes("*")) {
    return `${itemPlural} matching ${term}`;
  }
  const source = `from the ${sourceName} ${sourceSingular}`;
  if (item === "*") return `all ${itemPlural} ${source}`;
  if (item.includes("*")) return `${itemPlural} matching ${item} ${source}`;
  return `${item} ${source}`;
}
