import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

const CONTAINS_WORD_RE = /^(\*:)?\*([^*:]+)\*$/;

export type GatewayPatternNouns = {
  itemSingular: string;
  itemPlural: string;
  sourceSingular: string;
  supportVirtualModels?: boolean;
};

/** Describes a gateway glob/exclude pattern in plain English (e.g. "Exclude tools matching delete_* from any server"). */
export function describeGatewayPattern(
  pattern: string,
  nouns: GatewayPatternNouns,
): string {
  const { isExclude, term } = splitExclude(pattern);
  const verb = isExclude ? "Exclude" : "Include";
  return `${verb} ${describeTerm(term, nouns)}`;
}

/**
 * Visible label for `*word*` and `*:*word*` patterns (e.g. `Tool name contains "search"`),
 * or null for patterns that read fine as typed.
 */
export function labelGatewayWordPattern(
  pattern: string,
  nouns: GatewayPatternNouns,
): string | null {
  const { isExclude, term } = splitExclude(pattern);
  const match = describeWordMatch(term, nouns);
  if (match === null) return null;
  return isExclude
    ? `Exclude: ${match}`
    : `${match.charAt(0).toUpperCase()}${match.slice(1)}`;
}

function splitExclude(pattern: string) {
  const isExclude = pattern.startsWith("-");
  return { isExclude, term: isExclude ? pattern.slice(1).trim() : pattern };
}

function describeWordMatch(
  term: string,
  { itemSingular, sourceSingular }: GatewayPatternNouns,
): string | null {
  const match = CONTAINS_WORD_RE.exec(term);
  if (!match) return null;
  const scope = match[1]
    ? itemSingular
    : `${sourceSingular} or ${itemSingular}`;
  return `${scope} name contains "${match[2]}"`;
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
  const wordMatch = describeWordMatch(term, nouns);
  if (wordMatch !== null) return `${itemPlural} whose ${wordMatch}`;
  const separator = term.indexOf(":");
  if (separator === -1) {
    return term.startsWith("*")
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
