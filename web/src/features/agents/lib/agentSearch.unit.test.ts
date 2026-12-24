// @vitest-environment node
import { expect, it } from "vitest";
import { EVENTS_FIELD_REGISTRY } from "@/src/features/search-bar/lib/fields";
import { planCommit } from "@/src/features/search-bar/lib/commit";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";
import {
  flattenOptions,
  planInputCompletions,
} from "@/src/features/search-bar/lib/completions";
import {
  agentChartSearchFieldReason,
  projectAgentSearchFilters,
  splitAgentSearchFilters,
  withAgentSearchField,
  withAgentRunSearchField,
} from "./agentSearch";
import { toChartFilters } from "@/src/features/chart-view/lib/chartFilterCompatibility";
import { agentScopeFromSelection } from "./agentScope";
import { agentRowsHref, MAX_AGENT_NAME_QUERY_LENGTH } from "./agentLinks";

it("projects the positive run-only selection into scope and leaves native filters separate", () => {
  const registry = withAgentRunSearchField(EVENTS_FIELD_REGISTRY);
  const result = planCommit("isAgentRun:true", undefined, registry);
  expect(result).toMatchObject({
    status: "committed",
    filters: [
      {
        type: "boolean",
        column: "isAgentRun",
        operator: "=",
        value: true,
      },
    ],
  });
  if (result.status !== "committed")
    throw new Error("Expected a recorded-start filter");
  expect(filterStateToQueryText(result.filters, {}, registry).text).toBe(
    "isAgentRun:true",
  );
  const split = splitAgentSearchFilters(result.filters);
  expect(split).toEqual({ filters: [], agentName: null, requireRun: true });
  expect(agentScopeFromSelection(split.agentName, split.requireRun)).toEqual({
    requireRun: true,
  });
  expect(
    projectAgentSearchFilters(split.filters, split.agentName, split.requireRun),
  ).toEqual(result.filters);
  expect(agentScopeFromSelection(null, false)).toBeUndefined();
  expect(agentScopeFromSelection("Researcher", true)).toEqual({
    name: "Researcher",
    requireRun: true,
  });
  expect(planCommit("isAgentRun:false", undefined, registry).status).toBe(
    "invalid",
  );
  const choices = flattenOptions(
    planInputCompletions(
      {
        input: "isAgentRun:",
        caret: 11,
        currentQueryText: "isAgentRun:",
        recents: [],
        observed: {},
      },
      registry,
    ),
  );
  expect(
    choices
      .filter((choice) => choice.kind === "value")
      .map((choice) => (choice.kind === "value" ? choice.value : null)),
  ).toEqual(["true"]);
});

it("round-trips an exact agent scope separately from ordinary filters and full text", () => {
  const registry = withAgentSearchField(EVENTS_FIELD_REGISTRY);
  const name = "Researcher + Planner/研";
  for (const field of ["agentName:", "agent:", "agent_name:", "agentName:="]) {
    const result = planCommit(
      `${field}"${name}" level:ERROR timeout`,
      undefined,
      registry,
    );
    expect(result.status).toBe("committed");
    if (result.status !== "committed")
      throw new Error("Expected valid agent query");
    const split = splitAgentSearchFilters(result.filters);
    expect(split.agentName).toBe(name);
    expect(split.filters).toEqual([
      {
        type: "stringOptions",
        column: "level",
        operator: "any of",
        value: ["ERROR"],
      },
    ]);
    expect(result.searchQuery).toBe("timeout");
    const projected = projectAgentSearchFilters(split.filters, split.agentName);
    const text = filterStateToQueryText(
      projected,
      { searchQuery: result.searchQuery, searchType: result.searchType },
      registry,
    );
    expect(text.skippedFilters).toEqual([]);
    expect(text.text).toContain("agentName:");
    const restored = planCommit(text.text, undefined, registry);
    expect(restored).toMatchObject({
      status: "committed",
      filters: projected,
      searchQuery: "timeout",
    });
    expect(
      splitAgentSearchFilters(projectAgentSearchFilters(split.filters, null)),
    ).toEqual({ agentName: null, filters: split.filters });
  }
  const both = planCommit(
    "agentName:Researcher isAgentRun:true level:ERROR",
    undefined,
    registry,
  );
  expect(both.status).toBe("committed");
  if (both.status !== "committed") throw new Error("Expected valid scope");
  expect(splitAgentSearchFilters(both.filters)).toEqual({
    agentName: "Researcher",
    requireRun: true,
    filters: [
      {
        type: "stringOptions",
        column: "level",
        operator: "any of",
        value: ["ERROR"],
      },
    ],
  });
  expect(registry.aiFilterPrompt).toBe(false);
  expect(EVENTS_FIELD_REGISTRY.resolveField("agentName")).toBeNull();
});

it("refuses unsupported agent expressions before the host can broaden or drop scope", () => {
  const registry = withAgentSearchField(EVENTS_FIELD_REGISTRY);
  for (const query of [
    "-agentName:Researcher",
    "agentName:*Research*",
    "agentName:(Researcher OR Planner)",
    "agentName:Researcher agent:Planner",
    "has:agentName",
    "agentName:" + "x".repeat(MAX_AGENT_NAME_QUERY_LENGTH + 1),
  ]) {
    expect(planCommit(query, undefined, registry).status, query).toBe(
      "invalid",
    );
  }
  expect(() =>
    splitAgentSearchFilters([
      {
        type: "stringOptions",
        column: "agentName",
        operator: "none of",
        value: ["Researcher"],
      },
    ]),
  ).toThrow("one exact agentName");
});

it("completes the canonical field and observed exact names through the native planner", () => {
  const registry = withAgentSearchField(EVENTS_FIELD_REGISTRY);
  const options = (input: string) =>
    flattenOptions(
      planInputCompletions(
        {
          input,
          caret: input.length,
          currentQueryText: input,
          recents: [],
          observed: { agentName: [{ value: "Researcher" }] },
        },
        registry,
      ),
    );
  expect(options("agen")).toContainEqual(
    expect.objectContaining({ kind: "field", fieldId: "agentName" }),
  );
  expect(options("agentName:")).toContainEqual(
    expect.objectContaining({ kind: "value", value: "Researcher" }),
  );
});

it("does not promote legacy virtual filters into scope when the pilot is unavailable", () => {
  const ordinary = {
    type: "stringOptions" as const,
    column: "level",
    operator: "any of" as const,
    value: ["ERROR"],
  };
  const legacy = [
    {
      type: "stringOptions" as const,
      column: "agentName",
      operator: "any of" as const,
      value: ["Researcher"],
    },
    {
      type: "boolean" as const,
      column: "requireAgentRun",
      operator: "=" as const,
      value: true,
    },
    ordinary,
  ];
  const denied = splitAgentSearchFilters(legacy, false);
  expect(denied).toEqual({ filters: [ordinary], agentName: null });
  expect(
    agentScopeFromSelection(denied.agentName, denied.requireRun),
  ).toBeUndefined();
  expect(splitAgentSearchFilters(legacy, true)).toEqual({
    filters: [ordinary],
    agentName: "Researcher",
    requireRun: true,
  });
});

it("marks both scope tokens as applied while only forwarding supported ordinary chart filters", () => {
  const registry = withAgentSearchField(EVENTS_FIELD_REGISTRY);
  const result = planCommit(
    "agentName:Researcher isAgentRun:true level:ERROR latency:>2",
    undefined,
    registry,
  );
  if (result.status !== "committed") throw new Error("Expected valid scope");
  const { agentName, requireRun, filters } = splitAgentSearchFilters(
    result.filters,
  );
  expect(agentScopeFromSelection(agentName, requireRun)).toEqual({
    name: "Researcher",
    requireRun: true,
  });
  for (const field of ["agentName", "agent", "isAgentRun", "level"]) {
    expect(agentChartSearchFieldReason(field, registry), field).toBeNull();
  }
  expect(agentChartSearchFieldReason("latency", registry)).not.toBeNull();
  expect(toChartFilters(filters).map((filter) => filter.column)).toEqual([
    "level",
  ]);
});

it("opens the same agent rows without inheriting saved Tracing filters or hidden environments", () => {
  const link = agentRowsHref(
    "project",
    { name: "Researcher" },
    { from: new Date("2026-12-01"), to: new Date("2026-12-02") },
  );
  const params = new URL(link, "https://local.invalid").searchParams;
  expect(params.get("filter")).toBe("");
  expect(params.get("showAllEnvironments")).toBe("true");
  expect(params.get("agent")).toBe("Researcher");
});

it("still suggests list, number, and date fields once agent fields restrict their operators", () => {
  const labels = (registry: typeof EVENTS_FIELD_REGISTRY) =>
    flattenOptions(
      planInputCompletions(
        {
          input: "",
          caret: 0,
          observed: {},
          recents: [],
          currentQueryText: "",
        },
        registry,
      ),
    ).map((option) => option.label);
  expect(labels(withAgentSearchField(EVENTS_FIELD_REGISTRY))).toEqual(
    expect.arrayContaining(EVENTS_FIELD_REGISTRY.fields.map(({ id }) => id)),
  );
});
