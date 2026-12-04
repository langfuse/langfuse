import { parseViewDefinition } from "@/src/features/views/definition/schema";
import { viewTemplate } from "@/src/features/views/definition/templates";
import { buildRequestCall } from "@/src/features/views/data/requests";

describe("view requests", () => {
  it("rejects a saved definition that names a project", () => {
    const definition = viewTemplate("agents");
    const request = definition.pages[0]!.requests[0]!;
    const result = parseViewDefinition({
      ...definition,
      pages: [
        {
          ...definition.pages[0]!,
          requests: [{ ...request, projectId: "other-project" }],
        },
        ...definition.pages.slice(1),
      ],
    });
    expect(result.ok).toBe(false);
  });

  it("sends every request of the agent template to the route project", () => {
    const definition = viewTemplate("agents");
    expect(parseViewDefinition(definition).ok).toBe(true);
    const context = {
      projectId: "route-project",
      params: { agent: "Planner", traceId: "trace-1" },
      from: new Date("2026-01-01T00:00:00Z"),
      to: new Date("2026-01-08T00:00:00Z"),
      pageFilters: [],
    };
    const calls = definition.pages.flatMap((page) =>
      page.requests.map((request) => buildRequestCall(request, context)),
    );
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call?.input.projectId).toBe("route-project");
    }
  });
});
