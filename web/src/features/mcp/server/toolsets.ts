/**
 * MCP toolsets
 *
 * Clients pick the tools they load with `?toolsets=prompts,datasets` on the
 * connection URL, so tool definitions they never call stay out of their
 * context. It narrows `tools/list` only: it saves context, it does not restrict
 * access, which is what the API key's role is for. Unknown names are ignored,
 * so saved URLs survive a renamed toolset; a parameter that names no known
 * toolset lists no tools. Without the parameter every tool is listed.
 */

const MCP_TOOLSETS = [
  "prompts",
  "skills",
  "observations",
  "metrics",
  "scores",
  "comments",
  "datasets",
  "experiments",
  "annotation_queues",
  "evaluators",
  "dashboards",
  "reports",
  "apps",
  "models",
  "topics",
  "alerts",
  "media",
  "platform",
  "projects",
  "halo",
] as const;

export type McpToolset = (typeof MCP_TOOLSETS)[number];

type QueryValue = string | string[] | undefined;

/**
 * readSelectedToolsets reads `toolsets` from the request query. It returns
 * undefined, which lists every tool, when the query has no `toolsets`.
 */
export function readSelectedToolsets(
  query: Partial<Record<string, QueryValue>>,
): ReadonlySet<McpToolset> | undefined {
  if (query.toolsets === undefined) return undefined;
  const requested = [query.toolsets]
    .flat()
    .flatMap((value) => value.split(","))
    .map((name) => name.trim().toLowerCase());
  return new Set(MCP_TOOLSETS.filter((toolset) => requested.includes(toolset)));
}
