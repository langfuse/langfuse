// @vitest-environment node
import { expect, it, vi } from "vitest";
import { type AgentScope } from "@langfuse/shared";
import { buildAgentSidebarFilters } from "./agentSidebarFacets";

const build = (scope: AgentScope | undefined) => {
  const onScopeChange = vi.fn();
  const [agent, run] = buildAgentSidebarFilters({
    scope,
    names: ["Planner", "Researcher"],
    loading: false,
    expanded: [],
    onScopeChange,
  });
  return { agent, run, onScopeChange };
};

it("keeps one agent selected and leaves the other half of the scope alone", () => {
  const scoped = build({ name: "Planner", requireRun: true });
  expect(scoped.agent.value).toEqual(["Planner"]);
  expect(scoped.run.value).toEqual(["True"]);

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

  const unscoped = build(undefined);
  expect(unscoped.agent.isActive).toBe(false);
  unscoped.run.onChange(["True"]);
  expect(unscoped.onScopeChange).toHaveBeenLastCalledWith({ requireRun: true });
});
