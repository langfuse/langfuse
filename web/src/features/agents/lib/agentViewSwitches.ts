import { type ParsedUrlQuery } from "querystring";

const VIEWS = ["cards", "list", "table", "tableplus"] as const;

/** The All agents layout named in the address; cards when none is. */
export const agentViewOf = (query: ParsedUrlQuery) =>
  VIEWS.find((view) => view === query.view) ?? "cards";

/** `surface=boxes` in the address puts the Sankey view's list in a box. */
export const agentBoxedOf = (query: ParsedUrlQuery) =>
  query.surface === "boxes";

/** The table view's blocks: centred, seven tenths of a wide page. */
export const AGENT_TABLE_WIDTH = "@5xl:mx-auto @5xl:w-7/10 @5xl:min-w-4xl";

/** The table+ view's blocks: centred, half of a wide page. */
export const AGENT_PLUS_WIDTH = "@5xl:mx-auto @5xl:w-1/2 @5xl:min-w-3xl";

const SORTS = ["traces", "name", "lastRun", "cost"] as const;
export type AgentSort = (typeof SORTS)[number];

/** What `sort=` in the address orders the table+ list by; traces when it names nothing. */
export const agentSortOf = (query: ParsedUrlQuery): AgentSort =>
  SORTS.find((sort) => sort === query.sort) ?? "traces";
