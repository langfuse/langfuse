/** A new scoped view starts at its first row and closes the previous trace selection. */
export const CLEAR_AGENT_SELECTION = {
  page: undefined,
  pageIndex: undefined,
  peek: undefined,
  peekView: undefined,
  observation: undefined,
  traceId: undefined,
  timestamp: undefined,
  display: undefined,
  aggregation: undefined,
};
import { StringParam } from "use-query-params";

export const AGENT_NAVIGATION_PARAMS = {
  tab: StringParam,
  page: StringParam,
  pageIndex: StringParam,
  peek: StringParam,
  peekView: StringParam,
  observation: StringParam,
  traceId: StringParam,
  timestamp: StringParam,
  display: StringParam,
  aggregation: StringParam,
};
