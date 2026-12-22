import { GATEWAY_VIRTUAL_MODEL_PREFIX } from "@/src/features/ai-gateway/constants/gatewayVirtualModels";

const CONTAINS_WORD_RE = /^\*([^*:]+)\*$/;

/** Describes a gateway glob/exclude pattern in plain English (e.g. "Exclude tools matching delete_* from any server"). */
export function describeGatewayPattern(
  pattern: string,
  options: {
    itemPlural: string;
    sourceSingular: string;
    /** When set, `*word*` is described as matching the source or item name. */
    itemSingular?: string;
    supportVirtualModels?: boolean;
  },
): string {
  const isExclude = pattern.startsWith("-");
  const verb = isExclude ? "Exclude" : "Include";
  const term = isExclude ? pattern.slice(1).trim() : pattern;
  return `${verb} ${describeTerm(term, options)}`;
}

function describeTerm(
  term: string,
  options: {
    itemPlural: string;
    sourceSingular: string;
    itemSingular?: string;
    supportVirtualModels?: boolean;
  },
): string {
  const { itemPlural, sourceSingular, itemSingular } = options;
  if (term === "*") return `all ${itemPlural}`;
  if (options.supportVirtualModels) {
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
  const separator = term.indexOf(":");
  if (separator === -1) {
    const word = CONTAINS_WORD_RE.exec(term)?.[1];
    if (itemSingular && word) {
      return `${itemPlural} whose ${sourceSingular} or ${itemSingular} name contains "${word}"`;
    }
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
