import { isGatewayExcludePattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/isGatewayExcludePattern";

/** A sentence describing what an MCP tool pattern does, e.g. "Exclude tools matching delete_* from any server". */
export function describeGatewayMcpToolPattern(pattern: string): string {
  const isExclude = isGatewayExcludePattern(pattern);
  const verb = isExclude ? "Exclude" : "Include";
  const term = isExclude ? pattern.slice(1) : pattern;
  return `${verb} ${describeTerm(term)}`;
}

function describeTerm(term: string): string {
  if (term === "*") return "all tools";
  const separator = term.indexOf(":");
  if (separator === -1) return `tools matching ${term} from any server`;
  const server = term.slice(0, separator);
  const tool = term.slice(separator + 1);
  if (server.includes("*")) {
    if (tool === "*") return `all tools from servers matching ${server}`;
    return `tools matching ${tool} from servers matching ${server}`;
  }
  const source = `from the ${server} server`;
  if (tool === "*") return `all tools ${source}`;
  if (tool.includes("*")) return `tools matching ${tool} ${source}`;
  return `${tool} ${source}`;
}
