// @vitest-environment node
import { expect, it, vi } from "vitest";
import { type AgentScope } from "@langfuse/shared";
import { withAgentSidebarFilters } from "./agentSidebarFacets";

const build = (scope: AgentScope | undefined) => {
  const onScopeChange = vi.fn();
  const clearAll = vi.fn();
  const sidebar = withAgentSidebarFilters(
    {
      filters: [],
      expanded: [],
      onExpandedChange: vi.fn(),
      clearAll,
      draftResetKey: 0,
      isFiltered: false,
      setFilterState: vi.fn(),
    },
    {
      scope,
      names: {
        linkableNames: ["Planner", "Researcher"],
        loading: false,
        failed: false,
        refreshing: false,
        accessDenied: false,
        retry: vi.fn(),
      },
      onScopeChange,
    },
  );
  const [agent, run] = sidebar.filters;
  if (agent.type !== "categorical" || run.type !== "categorical")
    throw new Error("agent facets are categorical");
  return { sidebar, agent, run, onScopeChange, clearAll };
};

it("keeps one agent selected and leaves the other half of the scope alone", () => {
  const scoped = build({ name: "Planner", requireRun: true });
  expect(scoped.agent.value).toEqual(["Planner"]);
  expect(scoped.run.value).toEqual(["True"]);
  expect(scoped.sidebar.isFiltered).toBe(true);

  // Checking a second agent switches to it instead of selecting both.
  scoped.agent.onChange(["Planner", "Researcher"]);
  expect(scoped.onScopeChange).toHaveBeenLastCalledWith({
    name: "Researcher",
    requireRun: true,
  });

  scoped.agent.onChange([]);
  expect(scoped.onScopeChange).toHaveBeenLastCalledWith({ requireRun: true });

  scoped.run.onChange([]);
  expect(scoped.onScopeChange).toHaveBeenLastCalledWith({ name: "Planner" });

  scoped.sidebar.clearAll();
  expect(scoped.clearAll).toHaveBeenCalledOnce();
  expect(scoped.onScopeChange).toHaveBeenLastCalledWith(undefined);

  const unscoped = build(undefined);
  expect(unscoped.agent.isActive).toBe(false);
  expect(unscoped.sidebar.isFiltered).toBe(false);
  unscoped.run.onChange(["True"]);
  expect(unscoped.onScopeChange).toHaveBeenLastCalledWith({ requireRun: true });
});
