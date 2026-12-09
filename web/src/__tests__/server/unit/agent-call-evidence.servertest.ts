import { expect, it } from "vitest";
import { classifyAgentObservation } from "@langfuse/shared";
import { callsInTrace } from "@/src/features/agents/server/callEvidence";

it("uses execution evidence and unbroken parent chains, never sibling order or labels alone", () => {
  const native = (name: string) => ({
    "attributes.gen_ai.agent.name": name,
    "attributes.gen_ai.operation.name": "invoke_agent",
    "scope.name": "pydantic-ai",
  });
  const node = (
    id: string,
    parentObservationId: string | null,
    metadata: Record<string, string>,
    type = "SPAN",
    inScope = true,
  ) => ({
    id,
    parentObservationId,
    traceId: "trace",
    type,
    name: id,
    startTime: "2026-02-01T00:00:00Z",
    endTime: "2026-02-01T00:00:01Z",
    inScope,
    evidence: classifyAgentObservation({ type, name: id, metadata }),
  });
  const parent = node("parent", null, native("Planner"));
  const tool = node("tool", "parent", {}, "TOOL");
  const intermediate = node("intermediate", "tool", {}, "EVENT");
  const child = node("child", "intermediate", native("Researcher"));
  const sibling = node("sibling", null, native("Reviewer"));
  const structure = {
    observations: [parent, tool, intermediate, child, sibling],
    complete: true,
    limit: 2000,
    readCount: 5,
  };
  expect(callsInTrace(structure)).toEqual([
    {
      from: "Planner",
      to: "Researcher",
      count: 1,
      examples: [
        {
          traceId: "trace",
          observationId: "child",
          startTime: child.startTime,
        },
      ],
    },
  ]);
  expect(callsInTrace({ ...structure, complete: false })).toEqual([]);
  expect(
    callsInTrace({
      ...structure,
      observations: [parent, intermediate, child, sibling],
    }),
  ).toEqual([]);
  expect(
    callsInTrace({
      ...structure,
      observations: [
        parent,
        tool,
        node("intermediate", "tool", { lc_agent_name: "Unknown" }, "CHAIN"),
        child,
      ],
    }),
  ).toEqual([]);
  expect(
    callsInTrace({
      ...structure,
      observations: [
        parent,
        node("tool", "parent", {
          ...native("Planner"),
          lc_agent_name: "Other",
        }),
        intermediate,
        child,
      ],
    }),
  ).toEqual([]);
  expect(
    callsInTrace({
      ...structure,
      observations: [parent, tool, intermediate, { ...child, inScope: false }],
    }),
  ).toEqual([]);
  expect(
    classifyAgentObservation({
      type: "AGENT",
      metadata: { ...native("Planner"), "scope.name": "gen_ai" },
    }).kind,
  ).toBe("observation");
  expect(
    classifyAgentObservation({
      type: "AGENT",
      metadata: {
        ...native("Planner"),
        "attributes.gen_ai.operation.name": "create_agent",
      },
    }).kind,
  ).toBe("observation");
  expect(
    classifyAgentObservation({
      type: "AGENT",
      metadata: JSON.stringify({
        "attributes.agent.name": "Researcher",
        "attributes.openinference.span.kind": "AGENT",
      }),
    }).kind,
  ).toBe("run");
  expect(
    classifyAgentObservation({
      type: "AGENT",
      name: "Agent workflow",
      metadata: {
        attributes: { "openinference.span.kind": "AGENT" },
        scope: { name: "openinference.instrumentation.openai_agents" },
      },
    }).potentialBoundary,
  ).toBe(false);
});
