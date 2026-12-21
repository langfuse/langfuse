import { eventsSearchRegistry } from "@/src/features/events/config/eventsSearchRegistry";
import { withAgentSearchField } from "./agentSearch";

/** What the search bar on an agent's rows can type. */
export const AGENT_SEARCH_REGISTRY = {
  ...eventsSearchRegistry(["topics"]),
  aiFilterPrompt: false,
  searchPlaceholder: "Search",
};
/** Knows the scope fields, so the scope can be drawn; the editable query cannot type them. */
export const AGENT_SCOPE_REGISTRY = withAgentSearchField(AGENT_SEARCH_REGISTRY);
