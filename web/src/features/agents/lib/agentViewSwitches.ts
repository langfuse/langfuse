import { type ParsedUrlQuery } from "querystring";

const VIEWS = ["cards", "list", "table"] as const;

/** The All agents layout named in the address; cards when none is. `tableplus` also names the table. */
export const agentViewOf = (query: ParsedUrlQuery) =>
  query.view === "tableplus"
    ? "table"
    : (VIEWS.find((view) => view === query.view) ?? "cards");

/** `surface=boxes` in the address puts the Sankey view's list in a box. */
export const agentBoxedOf = (query: ParsedUrlQuery) =>
  query.surface === "boxes";

const SORTS = ["traces", "name", "lastRun", "cost"] as const;
export type AgentSort = (typeof SORTS)[number];

/** What `sort=` in the address orders the table by; traces when it names nothing. */
export const agentSortOf = (query: ParsedUrlQuery): AgentSort =>
  SORTS.find((sort) => sort === query.sort) ?? "traces";
