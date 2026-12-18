import { type ParsedUrlQuery } from "querystring";

const VIEWS = ["cards", "list", "table"] as const;

/** The address key of the All agents layout; its own, since the trace viewer writes `view`. */
export const AGENT_VIEW_KEY = "agentView";

/** The address keys an agent link carries and the way back keeps. */
export const AGENT_SWITCH_KEYS = [
  AGENT_VIEW_KEY,
  "surface",
  "sort",
  "data",
  "count",
] as const;

/** The All agents layout named in the address; cards when none is. */
export const agentViewOf = (query: ParsedUrlQuery) =>
  VIEWS.find((view) => view === query[AGENT_VIEW_KEY]) ?? "cards";

/** `surface=boxes` in the address puts the Sankey view's list in a box. */
export const agentBoxedOf = (query: ParsedUrlQuery) =>
  query.surface === "boxes";

const SORTS = ["traces", "name", "lastRun", "cost"] as const;
export type AgentSort = (typeof SORTS)[number];

/** What `sort=` in the address orders the table by; traces when it names nothing. */
export const agentSortOf = (query: ParsedUrlQuery): AgentSort =>
  SORTS.find((sort) => sort === query.sort) ?? "traces";
