// No test dependencies from shared
vi.mock("@langfuse/shared", () => ({
  ObservationType: {
    SPAN: "SPAN",
    EVENT: "EVENT",
    GENERATION: "GENERATION",
    AGENT: "AGENT",
    TOOL: "TOOL",
    CHAIN: "CHAIN",
    RETRIEVER: "RETRIEVER",
    EVALUATOR: "EVALUATOR",
    EMBEDDING: "EMBEDDING",
    GUARDRAIL: "GUARDRAIL",
  },
}));

import { buildStepData } from "@/src/features/trace-graph-view/buildStepData";
import {
  LANGFUSE_END_NODE_NAME,
  LANGFUSE_START_NODE_NAME,
  type AgentGraphDataResponse,
} from "@/src/features/trace-graph-view/types";

describe("buildStepData", () => {
  const createMockObservation = (
    overrides: Partial<AgentGraphDataResponse> = {},
  ): AgentGraphDataResponse => ({
    id: "mock-id",
    name: "mock-name",
    node: null,
    step: null,
    parentObservationId: null,
    startTime: "2025-08-21 18:53:25.571",
    endTime: "2025-08-21 18:53:25.587",
    observationType: "AGENT",
    ...overrides,
  });

  describe("inverted time ranges", () => {
    it("makes progress when a group contains inverted time ranges", () => {
      const observations = [
        createMockObservation({
          id: "generation-1",
          name: "generation-1",
          startTime: "2026-05-27T09:17:52.469Z",
          endTime: "2026-05-27T09:17:56.536Z",
        }),
        createMockObservation({
          id: "generation-2",
          name: "generation-2",
          startTime: "2026-05-27T09:17:52.556Z",
          endTime: "2026-05-27T09:17:57.301Z",
        }),
        createMockObservation({
          id: "inverted-tool-1",
          name: "inverted-tool-1",
          startTime: "2026-05-27T09:17:55.846Z",
          endTime: "2026-05-27T09:17:52.468Z",
        }),
        createMockObservation({
          id: "inverted-tool-2",
          name: "inverted-tool-2",
          startTime: "2026-05-27T09:17:56.536Z",
          endTime: "2026-05-27T09:17:52.556Z",
        }),
      ];
      const result = buildStepData(observations);
      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      expect(userObservations.map((obs) => obs.id)).toEqual([
        "generation-1",
        "generation-2",
        "inverted-tool-1",
        "inverted-tool-2",
      ]);
      expect(userObservations.every((obs) => obs.step !== null)).toBe(true);
    });
  });

  describe("basic sequential timing", () => {
    it("should put sequential observations in different steps", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "obs1",
          name: "first",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.100",
        }),
        createMockObservation({
          id: "obs2",
          name: "second",
          startTime: "2025-08-21 18:53:25.200", // Starts after first ends
          endTime: "2025-08-21 18:53:25.300",
        }),
      ];

      const result = buildStepData(observations);

      // Remove system nodes for easier testing
      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      expect(userObservations).toHaveLength(2);

      const first = userObservations.find((obs) => obs.name === "first");
      const second = userObservations.find((obs) => obs.name === "second");

      expect(first?.step).toBe(1);
      expect(second?.step).toBe(2);
    });
  });

  describe("overlapping observations", () => {
    it("should put overlapping observations in same step", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "obs1",
          name: "first",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.200",
        }),
        createMockObservation({
          id: "obs2",
          name: "second",
          startTime: "2025-08-21 18:53:25.100", // Starts before first ends
          endTime: "2025-08-21 18:53:25.300",
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      expect(userObservations).toHaveLength(2);

      const first = userObservations.find((obs) => obs.name === "first");
      const second = userObservations.find((obs) => obs.name === "second");

      expect(first?.step).toBe(1);
      expect(second?.step).toBe(1); // Same step due to overlap
    });

    it("should handle multiple parallel observations in same step", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "obs1",
          name: "first",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.300",
        }),
        createMockObservation({
          id: "obs2",
          name: "second",
          startTime: "2025-08-21 18:53:25.050", // Overlaps with first
          endTime: "2025-08-21 18:53:25.250",
        }),
        createMockObservation({
          id: "obs3",
          name: "third",
          startTime: "2025-08-21 18:53:25.150", // Overlaps with both first and second
          endTime: "2025-08-21 18:53:25.400",
        }),
        createMockObservation({
          id: "obs4",
          name: "fourth",
          startTime: "2025-08-21 18:53:25.500", // Starts after all others end - should be step 2
          endTime: "2025-08-21 18:53:25.600",
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));
      expect(userObservations).toHaveLength(4);

      const first = userObservations.find((obs) => obs.name === "first");
      const second = userObservations.find((obs) => obs.name === "second");
      const third = userObservations.find((obs) => obs.name === "third");
      const fourth = userObservations.find((obs) => obs.name === "fourth");

      // First three should all be in step 1 (parallel execution)
      expect(first?.step).toBe(1);
      expect(second?.step).toBe(1);
      expect(third?.step).toBe(1);

      // Fourth starts after all others end, so step 2 (sequential)
      expect(fourth?.step).toBe(2);
    });

    it("should handle complex cleanup scenario - observation added then kicked out", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "obs1",
          name: "long_task",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.500", // Long running task
        }),
        createMockObservation({
          id: "obs2",
          name: "short_overlap",
          startTime: "2025-08-21 18:53:25.100", // Starts before long_task ends (gets added to group)
          endTime: "2025-08-21 18:53:25.150", // But ends early
        }),
        createMockObservation({
          id: "obs3",
          name: "late_start",
          startTime: "2025-08-21 18:53:25.200", // Starts after short_overlap ends (gets kicked out during cleanup)
          endTime: "2025-08-21 18:53:25.300",
        }),
        createMockObservation({
          id: "obs4",
          name: "independent",
          startTime: "2025-08-21 18:53:25.600", // Completely separate, should be step 3
          endTime: "2025-08-21 18:53:25.700",
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));
      expect(userObservations).toHaveLength(4);

      const longTask = userObservations.find((obs) => obs.name === "long_task");
      const shortOverlap = userObservations.find(
        (obs) => obs.name === "short_overlap",
      );
      const lateStart = userObservations.find(
        (obs) => obs.name === "late_start",
      );
      const independent = userObservations.find(
        (obs) => obs.name === "independent",
      );

      // Expected behavior:
      // Step 1: long_task, short_overlap (they overlap)
      // late_start initially gets added because it starts before long_task ends (200 < 500)
      // BUT during cleanup, late_start gets kicked out because it starts after short_overlap ends (200 >= 150)
      // Step 2: late_start (processed in recursive call)
      // Step 3: independent (completely separate)

      expect(longTask?.step).toBe(1);
      expect(shortOverlap?.step).toBe(1); // Overlaps with long_task
      expect(lateStart?.step).toBe(2); // Kicked out during cleanup, processed recursively
      expect(independent?.step).toBe(3); // Sequential after everything else
    });
  });

  describe("parent-child constraints", () => {
    it("should enforce parent-child step ordering", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "parent",
          name: "parent_task",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.100",
          parentObservationId: null,
        }),
        createMockObservation({
          id: "child",
          name: "child_task",
          startTime: "2025-08-21 18:53:25.050", // Overlaps with parent
          endTime: "2025-08-21 18:53:25.150",
          parentObservationId: "parent",
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      const parent = userObservations.find((obs) => obs.name === "parent_task");
      const child = userObservations.find((obs) => obs.name === "child_task");

      expect(parent?.step).toBe(1);
      expect(child?.step).toBe(2); // Must be after parent despite timing overlap
    });

    it("should push subsequent steps forward when inserting child", () => {
      const observations: AgentGraphDataResponse[] = [
        // Parent in step 1
        createMockObservation({
          id: "parent",
          name: "parent_task",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.100",
          parentObservationId: null,
        }),
        // Child that would be step 1 due to timing, but should be step 2 due to parent constraint
        createMockObservation({
          id: "child",
          name: "child_task",
          startTime: "2025-08-21 18:53:25.050",
          endTime: "2025-08-21 18:53:25.080",
          parentObservationId: "parent",
        }),
        // Independent task that would be step 2 due to timing, should be pushed to step 3
        createMockObservation({
          id: "independent",
          name: "independent_task",
          startTime: "2025-08-21 18:53:25.200",
          endTime: "2025-08-21 18:53:25.300",
          parentObservationId: null,
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      const parent = userObservations.find((obs) => obs.name === "parent_task");
      const child = userObservations.find((obs) => obs.name === "child_task");
      const independent = userObservations.find(
        (obs) => obs.name === "independent_task",
      );

      expect(parent?.step).toBe(1);
      expect(child?.step).toBe(2); // Inserted due to parent constraint
      expect(independent?.step).toBe(3); // Pushed forward
    });

    it("should handle parent appearing after child in array processing order", () => {
      const observations: AgentGraphDataResponse[] = [
        // Child appears FIRST in array (would be processed first in loop)
        createMockObservation({
          id: "child",
          name: "child_task",
          startTime: "2025-08-21 18:53:25.050", // Overlaps with parent timing-wise
          endTime: "2025-08-21 18:53:25.080",
          parentObservationId: "parent",
        }),
        // Parent appears SECOND in array (would be processed second in loop)
        createMockObservation({
          id: "parent",
          name: "parent_task",
          startTime: "2025-08-21 18:53:25.000",
          endTime: "2025-08-21 18:53:25.100",
          parentObservationId: null,
        }),
      ];

      const result = buildStepData(observations);
      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      const parent = userObservations.find((obs) => obs.name === "parent_task");
      const child = userObservations.find((obs) => obs.name === "child_task");

      // Should still enforce parent-child constraint despite processing order
      expect(parent?.step).toBe(1);
      expect(child?.step).toBe(2);
    });
  });

  describe("real scenario - joke evaluation case", () => {
    it("should handle the create_joke_evaluation_agent and get_joke_database_inspiration case", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "785eaa36815cb1fa",
          name: "run_smolagents_joke_evaluation",
          startTime: "2025-08-21 18:53:25.570",
          endTime: "2025-08-21 18:53:40.573",
          parentObservationId: null,
        }),
        createMockObservation({
          id: "b8fcc9d3cf148524",
          name: "create_joke_evaluation_agent",
          startTime: "2025-08-21 18:53:25.571",
          endTime: "2025-08-21 18:53:25.587",
          parentObservationId: "785eaa36815cb1fa",
        }),
        createMockObservation({
          id: "55821479672f1de5",
          name: "get_joke_database_inspiration",
          startTime: "2025-08-21 18:53:27.446", // Starts after create_joke ends
          endTime: "2025-08-21 18:53:27.446",
          parentObservationId: "785eaa36815cb1fa",
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));

      const runAgent = userObservations.find(
        (obs) => obs.name === "run_smolagents_joke_evaluation",
      );
      const createAgent = userObservations.find(
        (obs) => obs.name === "create_joke_evaluation_agent",
      );
      const getData = userObservations.find(
        (obs) => obs.name === "get_joke_database_inspiration",
      );

      expect(runAgent?.step).toBe(1);
      expect(createAgent?.step).toBe(2); // Child of run_agent, so step 2
      expect(getData?.step).toBe(3); // Child of run_agent, but starts after create_agent ends, so step 3
    });
  });

  describe("edge cases", () => {
    it("should handle child starting before parent causing infinite loop (bug from trace 9f6079ff)", () => {
      // child starts BEFORE parent, creating infinite loop, see LFE-7096
      // The key is having multiple nested levels with same start times
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "root",
          name: "Root",
          startTime: "2025-10-07 12:27:33.826",
          endTime: "2025-10-07 12:27:33.829",
          parentObservationId: null,
        }),
        createMockObservation({
          id: "sibling1",
          name: "Sibling1",
          startTime: "2025-10-07 12:27:33.830",
          endTime: "2025-10-07 12:27:33.830",
          parentObservationId: "root",
        }),
        createMockObservation({
          id: "sibling2",
          name: "Sibling2",
          startTime: "2025-10-07 12:27:33.830",
          endTime: "2025-10-07 12:27:33.830",
          parentObservationId: "root",
        }),
        createMockObservation({
          id: "parent",
          name: "Parent",
          startTime: "2025-10-07 12:27:33.846", // Starts AFTER child
          endTime: "2025-10-07 12:27:39.276",
          parentObservationId: "root",
        }),
        createMockObservation({
          id: "child",
          name: "Child",
          startTime: "2025-10-07 12:27:33.830", // Starts BEFORE parent!
          endTime: "2025-10-07 12:27:39.274",
          parentObservationId: "parent",
        }),
        createMockObservation({
          id: "grandchild",
          name: "Grandchild",
          startTime: "2025-10-07 12:27:33.830",
          endTime: "2025-10-07 12:27:36.437",
          parentObservationId: "child",
        }),
        createMockObservation({
          id: "ggchild1",
          name: "GGChild1",
          startTime: "2025-10-07 12:27:33.830",
          endTime: "2025-10-07 12:27:33.830",
          parentObservationId: "grandchild",
        }),
        createMockObservation({
          id: "ggchild2",
          name: "GGChild2",
          startTime: "2025-10-07 12:27:33.830",
          endTime: "2025-10-07 12:27:33.830",
          parentObservationId: "grandchild",
        }),
        createMockObservation({
          id: "gggchild",
          name: "GGGChild",
          startTime: "2025-10-07 12:27:33.866",
          endTime: "2025-10-07 12:27:36.435",
          parentObservationId: "grandchild",
        }),
        createMockObservation({
          id: "ggggchild",
          name: "GGGGChild",
          startTime: "2025-10-07 12:27:33.866",
          endTime: "2025-10-07 12:27:36.434",
          parentObservationId: "gggchild",
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));
      const parent = userObservations.find((o) => o.name === "Parent");
      const child = userObservations.find((o) => o.name === "Child");

      // Constraint must be enforced
      expect(parent!.step!).toBeLessThan(child!.step!);
    });

    it(
      "should terminate when parent pointers form a cycle and still assign steps to well-formed nodes",
      { timeout: 2000 },
      () => {
        // o1 and o2 name each other as parent (malformed data): without the
        // ancestor-walk cycle guard in assignGlobalTimingSteps this walk would
        // loop forever; the MAX_ITERATIONS bound caps the unsatisfiable
        // constraint loop the cycle creates.
        const observations: AgentGraphDataResponse[] = [
          createMockObservation({
            id: "o1",
            name: "cycle-first",
            startTime: "2025-08-21 18:53:25.000",
            endTime: "2025-08-21 18:53:25.100",
            parentObservationId: "o2",
          }),
          createMockObservation({
            id: "o2",
            name: "cycle-second",
            startTime: "2025-08-21 18:53:25.050",
            endTime: "2025-08-21 18:53:25.150",
            parentObservationId: "o1",
          }),
          createMockObservation({
            id: "root",
            name: "well-formed-root",
            startTime: "2025-08-21 18:53:25.020",
            endTime: "2025-08-21 18:53:25.120",
            parentObservationId: null,
          }),
        ];

        const result = buildStepData(observations);

        const userObservations = result.filter(
          (obs) => !obs.name.includes("__"),
        );
        expect(userObservations).toHaveLength(3);

        const root = userObservations.find(
          (obs) => obs.name === "well-formed-root",
        );
        expect(root?.step).toEqual(expect.any(Number));
      },
    );

    it("should handle empty array", () => {
      const result = buildStepData([]);
      // Should only have system nodes (__start__, __end__)
      expect(result).toHaveLength(2);
      expect(result.every((obs) => obs.name.includes("__"))).toBe(true);
    });

    it(
      "should group a long sequential chain without overflowing the call stack",
      { timeout: 15_000 },
      () => {
        // Each non-overlapping observation becomes its own step group. A
        // recursive walk overflows the browser stack on a long sequential
        // trace even when every group makes progress.
        const COUNT = 8_000;
        const base = Date.parse("2025-08-21T18:53:25.000Z");
        const observations: AgentGraphDataResponse[] = Array.from(
          { length: COUNT },
          (_, i) =>
            createMockObservation({
              id: `seq-${i}`,
              name: `seq-${i}`,
              startTime: new Date(base + i * 20).toISOString(),
              endTime: new Date(base + i * 20 + 10).toISOString(),
            }),
        );

        const result = buildStepData(observations);
        const userObservations = result.filter(
          (obs) => !obs.name.includes("__"),
        );

        expect(userObservations).toHaveLength(COUNT);
        expect(userObservations[0].step).toBe(1);
        expect(userObservations[COUNT - 1].step).toBe(COUNT);
      },
    );

    it(
      "should handle large number of observations with identical timestamps just below limit",
      { timeout: 5000 },
      () => {
        // This tests the edge case: create exactly 249 SPAN observations
        // with complex timing patterns that could cause infinite recursion

        const observations: AgentGraphDataResponse[] = [];
        const baseTime = new Date("2025-08-28T19:32:09.000Z").getTime();

        // Create exactly 249 SPAN observations to test the edge case just under the limit
        for (let i = 0; i < 249; i++) {
          // Create pathological timing patterns:
          // - Many observations with identical start times
          // - Zero duration observations
          // - Complex parent-child relationships
          const groupIndex = Math.floor(i / 20); // Group every 20 observations
          const sameStartTime = baseTime + groupIndex * 100; // Same start time for each group
          const zeroDuration = i % 3 === 0; // Every 3rd observation has zero duration

          observations.push(
            createMockObservation({
              id: `span_${i.toString().padStart(3, "0")}`,
              name: `complex_task_${i}`,
              startTime: new Date(sameStartTime).toISOString(),
              endTime: new Date(
                sameStartTime + (zeroDuration ? 0 : 10 + (i % 5)),
              ).toISOString(),
              parentObservationId:
                i === 0
                  ? null
                  : `span_${Math.max(0, i - 5)
                      .toString()
                      .padStart(3, "0")}`,
              observationType: "SPAN", // All SPANs, no EVENTs to avoid filtering
            }),
          );
        }

        // 5 second timeout to catch infinite recursion is set via test options

        expect(() => {
          const result = buildStepData(observations);

          // Should process successfully without infinite recursion
          expect(result).toBeDefined();
          expect(Array.isArray(result)).toBe(true);
          // Should have more than 0 results since we're under the limit
          expect(result.length).toBeGreaterThan(0);
        }).not.toThrow();
      },
    );

    it("should handle single observation", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "single",
          name: "single_task",
        }),
      ];

      const result = buildStepData(observations);

      // Should have single observation plus system nodes
      const userObservations = result.filter((obs) => !obs.name.includes("__"));
      expect(userObservations).toHaveLength(1);
      expect(userObservations[0].step).toBe(1);
    });

    it("should filter out EVENT observation types", () => {
      const observations: AgentGraphDataResponse[] = [
        createMockObservation({
          id: "agent",
          name: "agent_task",
          observationType: "AGENT",
        }),
        createMockObservation({
          id: "span",
          name: "span_task",
          observationType: "SPAN", // Currently not filtered out
        }),
        createMockObservation({
          id: "event",
          name: "event_task",
          observationType: "EVENT", // Should be filtered out
        }),
      ];

      const result = buildStepData(observations);

      const userObservations = result.filter((obs) => !obs.name.includes("__"));
      expect(userObservations).toHaveLength(2);
      expect(userObservations[0].name).toBe("agent_task");
      expect(userObservations[1].name).toBe("span_task");
    });
  });

  describe("nested step adjustment", () => {
    const deepNestBudgetMs = 750;
    // id/step/node fingerprint of the direct adjustment on 200 turns × depth 15.
    const deepNestStepHash = "33803966";
    it(
      "matches the direct parent-child adjustment and finishes a deep nest quickly",
      { timeout: 30_000 },
      () => {
        const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
        try {
          for (const observations of parityFixtures()) {
            expect(buildStepData(observations)).toEqual(
              referenceBuildStepData(observations),
            );
          }

          const nested = sequentialNestedTurns(100, 15);
          expect(buildStepData(nested)).toEqual(referenceBuildStepData(nested));

          const deep = sequentialNestedTurns(200, 15);
          const started = performance.now();
          const result = buildStepData(deep);
          const elapsed = performance.now() - started;
          const hash = hashSteps(result);

          expect(elapsed, `hash=${hash}`).toBeLessThan(deepNestBudgetMs);
          expect(hash).toBe(deepNestStepHash);
          expect(result.filter((obs) => !obs.id.startsWith("__"))).toHaveLength(
            200 * 15 + 1,
          );
          expect(childrenFollowParents(result)).toBe(true);
        } finally {
          debug.mockRestore();
        }
      },
    );
  });
});

function sequentialNestedTurns(
  turns: number,
  depth: number,
): AgentGraphDataResponse[] {
  const at = (ms: number) => new Date(1e12 + ms).toISOString();
  const observations: AgentGraphDataResponse[] = [
    {
      id: "root",
      name: "agent",
      node: null,
      step: null,
      parentObservationId: null,
      startTime: at(0),
      endTime: at(turns * 1000 + 5),
      observationType: "AGENT",
    },
  ];

  for (let turn = 0; turn < turns; turn++) {
    let parent = "root";
    const start = turn * 1000;
    for (let level = 0; level < depth; level++) {
      const id = `t${turn}-${level}`;
      observations.push({
        id,
        name: `n${level}`,
        node: null,
        step: null,
        parentObservationId: parent,
        startTime: at(start + level),
        endTime: at(start + 900 - level),
        observationType: level === depth - 1 ? "GENERATION" : "SPAN",
      });
      parent = id;
    }
  }

  return observations;
}

function parityFixtures(): AgentGraphDataResponse[][] {
  const fixtures = [sequentialNestedTurns(12, 8), ancestorNotPushed()];
  for (let seed = 1; seed <= 40; seed++) fixtures.push(randomTrace(seed));
  return fixtures;
}

function ancestorNotPushed(): AgentGraphDataResponse[] {
  const at = (ms: number) =>
    new Date(Date.UTC(2026, 2, 1, 0, 0, 0, ms)).toISOString();
  return [
    {
      id: "grandparent",
      name: "grandparent",
      node: null,
      step: null,
      parentObservationId: null,
      startTime: at(100),
      endTime: at(180),
      observationType: "AGENT",
    },
    {
      id: "parent",
      name: "parent",
      node: null,
      step: null,
      parentObservationId: "grandparent",
      startTime: at(0),
      endTime: at(40),
      observationType: "SPAN",
    },
    {
      id: "child",
      name: "child",
      node: null,
      step: null,
      parentObservationId: "parent",
      startTime: at(10),
      endTime: at(30),
      observationType: "GENERATION",
    },
    {
      id: "later",
      name: "later",
      node: null,
      step: null,
      parentObservationId: null,
      startTime: at(100),
      endTime: at(160),
      observationType: "SPAN",
    },
    {
      id: "event",
      name: "event",
      node: null,
      step: null,
      parentObservationId: "child",
      startTime: at(12),
      endTime: at(12),
      observationType: "EVENT",
    },
  ];
}

function randomTrace(seed: number): AgentGraphDataResponse[] {
  const rand = mulberry32(seed);
  const count = 8 + (seed % 12);
  const mode = seed % 5;
  const base = Date.parse("2026-04-01T00:00:00.000Z");
  const observations: AgentGraphDataResponse[] = [];

  for (let i = 0; i < count; i++) {
    const start = base + Math.floor(rand() * 400);
    const duration = Math.floor(rand() * 90);
    const openEnded = mode === 2 && rand() < 0.4;
    const inverted = mode === 2 && rand() < 0.25;
    let parentObservationId: string | null = null;
    if (i > 0 && mode !== 4) {
      if (mode === 1 && rand() < 0.25) parentObservationId = "missing-parent";
      else if (rand() < 0.7) {
        parentObservationId =
          observations[Math.floor(rand() * observations.length)].id;
      }
    }
    if (mode === 0 && i > 0) parentObservationId = observations[i - 1].id;

    const signedDuration = inverted ? -duration : duration;
    let observationType = "SPAN";
    if (rand() < 0.12) observationType = "EVENT";
    else if (i % 4 === 0) observationType = "GENERATION";

    observations.push({
      id: `n${i}`,
      name: `n${i}`,
      node: null,
      step: null,
      parentObservationId,
      startTime: new Date(start).toISOString(),
      endTime: openEnded
        ? undefined
        : new Date(start + signedDuration).toISOString(),
      observationType,
    });
  }

  if (mode === 3 && observations.length > 2) {
    observations.push({
      ...observations[1],
      name: "duplicate-id",
      startTime: new Date(base + 5_000 + seed).toISOString(),
      endTime: new Date(base + 5_040 + seed).toISOString(),
      parentObservationId: seed % 2 === 0 ? "missing-parent" : "n0",
    });
  }

  if (mode === 4 && observations.length > 2) {
    observations[0].parentObservationId = observations[1].id;
    observations[1].parentObservationId = observations[2].id;
    observations[2].parentObservationId = observations[0].id;
  }

  return observations;
}

function mulberry32(seed: number) {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function hashSteps(data: AgentGraphDataResponse[]): string {
  let hash = 0;
  for (const obs of data) {
    const chunk = `${obs.id}:${obs.step}:${obs.node};`;
    for (let i = 0; i < chunk.length; i++) {
      hash = (hash * 33 + chunk.charCodeAt(i)) % 4294967296;
    }
  }
  return hash.toString(16);
}

function childrenFollowParents(data: AgentGraphDataResponse[]): boolean {
  const byId = new Map(data.map((obs) => [obs.id, obs]));
  return data.every((obs) => {
    if (!obs.parentObservationId || obs.step === null) return true;
    if (obs.id.startsWith("__")) return true;
    const parent = byId.get(obs.parentObservationId);
    if (!parent || parent.step === null) return true;
    return obs.step >= parent.step + 1;
  });
}

// Direct parent-child adjustment kept so the faster pass cannot drift.
function referenceBuildStepData(
  agentGraphData: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  const filteredData = agentGraphData.filter(
    (item) => item.observationType !== "EVENT",
  );
  return referenceAddSystemNodes(referenceAssignSteps(filteredData));
}

function referenceTakeNextStepGroup(
  observations: AgentGraphDataResponse[],
  timestampCache: Map<string, { start: number; end: number }>,
): {
  cleanedGroup: AgentGraphDataResponse[];
  unprocessed: AgentGraphDataResponse[];
} {
  const currentGroup = [observations[0]];
  const remainingObs = observations.slice(1);
  let maxGroupEndTime = timestampCache.get(observations[0].id)!.end;

  for (const obs of remainingObs) {
    const obsStart = timestampCache.get(obs.id)!.start;
    if (obsStart >= maxGroupEndTime) break;

    const startsBeforeAnyFinishes = currentGroup.some((groupObs) => {
      const groupEnd = timestampCache.get(groupObs.id)!.end;
      return obsStart < groupEnd;
    });

    if (startsBeforeAnyFinishes) {
      currentGroup.push(obs);
      const obsEnd = timestampCache.get(obs.id)!.end;
      if (obsEnd > maxGroupEndTime) maxGroupEndTime = obsEnd;
    }
  }

  const cleanedGroup: AgentGraphDataResponse[] = [];
  const processedIds = new Set<string>();
  currentGroup.forEach((obs) => {
    const obsStart = timestampCache.get(obs.id)!.start;
    const startsAfterAnyOtherFinishes = currentGroup.some((otherObs) => {
      if (otherObs === obs) return false;
      const otherEnd = timestampCache.get(otherObs.id)!.end;
      return obsStart > otherEnd;
    });
    if (!startsAfterAnyOtherFinishes) {
      cleanedGroup.push(obs);
      processedIds.add(obs.id);
    }
  });

  if (cleanedGroup.length === 0) {
    cleanedGroup.push(...currentGroup);
    currentGroup.forEach((obs) => processedIds.add(obs.id));
  }

  return {
    cleanedGroup,
    unprocessed: observations.filter((obs) => !processedIds.has(obs.id)),
  };
}

function referenceAssignSteps(
  data: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  const dataCopy: AgentGraphDataResponse[] = [];
  const timestampCache = new Map<string, { start: number; end: number }>();
  for (const obs of data) {
    dataCopy.push({ ...obs });
    timestampCache.set(obs.id, {
      start: new Date(obs.startTime).getTime(),
      end: obs.endTime
        ? new Date(obs.endTime).getTime()
        : new Date(obs.startTime).getTime(),
    });
  }

  const sortedObs = [...dataCopy].sort(
    (a, b) => timestampCache.get(a.id)!.start - timestampCache.get(b.id)!.start,
  );
  const stepGroups: AgentGraphDataResponse[][] = [];
  let remaining = sortedObs;
  while (remaining.length > 0) {
    const remainingCount = remaining.length;
    const { cleanedGroup, unprocessed } = referenceTakeNextStepGroup(
      remaining,
      timestampCache,
    );
    if (cleanedGroup.length === 0 || unprocessed.length >= remainingCount) {
      stepGroups.push([remaining[0]]);
      remaining = remaining.slice(1);
      continue;
    }
    stepGroups.push(cleanedGroup);
    remaining = unprocessed;
  }

  let result: AgentGraphDataResponse[] = [];
  stepGroups.forEach((group, stepIndex) => {
    group.forEach((obs) => {
      obs.step = stepIndex + 1;
      obs.node = obs.name;
      result.push(obs);
    });
  });

  let constraintViolations = true;
  let iterationCount = 0;
  const MAX_ITERATIONS = 1500;
  while (constraintViolations) {
    iterationCount++;
    if (iterationCount > MAX_ITERATIONS) break;

    constraintViolations = false;
    const adjustments = new Map<string, number>();
    const obsMap = new Map(result.map((obs) => [obs.id, obs]));
    const ancestorsOf = (obsId: string) => {
      const ancestors = new Set<string>();
      let current = obsMap.get(obsId);
      while (current?.parentObservationId) {
        const parentId = current.parentObservationId;
        if (ancestors.has(parentId)) break;
        ancestors.add(parentId);
        current = obsMap.get(parentId);
      }
      return ancestors;
    };

    for (const obs of result) {
      if (!obs.parentObservationId || obs.step === null) continue;
      const parent = obsMap.get(obs.parentObservationId);
      if (!parent || parent.step === null) continue;
      const requiredMinStep = parent.step + 1;
      if (obs.step >= requiredMinStep) continue;

      constraintViolations = true;
      const ancestors = ancestorsOf(obs.id);
      for (const target of result) {
        if (target.step === null) continue;
        if (target.id === obs.id) {
          adjustments.set(
            target.id,
            (adjustments.get(target.id) || 0) + (requiredMinStep - obs.step),
          );
        } else if (
          target.step >= requiredMinStep &&
          !ancestors.has(target.id)
        ) {
          adjustments.set(target.id, (adjustments.get(target.id) || 0) + 1);
        }
      }
    }

    result = result.map((obs) => ({
      ...obs,
      step:
        obs.step !== null
          ? obs.step + (adjustments.get(obs.id) || 0)
          : obs.step,
    }));
  }

  return result;
}

function referenceAddSystemNodes(
  data: AgentGraphDataResponse[],
): AgentGraphDataResponse[] {
  const topLevelObs = data.find((obs) => !obs.parentObservationId);
  const systemTimestamp = "2024-01-01T00:00:00.000Z";
  const maxStep = Math.max(...data.map((obs) => obs.step || 0));
  return [
    ...data,
    {
      id: LANGFUSE_START_NODE_NAME,
      name: LANGFUSE_START_NODE_NAME,
      node: LANGFUSE_START_NODE_NAME,
      step: 0,
      parentObservationId: topLevelObs?.parentObservationId || null,
      startTime: systemTimestamp,
      endTime: systemTimestamp,
      observationType: "LANGGRAPH_SYSTEM",
    },
    {
      id: LANGFUSE_END_NODE_NAME,
      name: LANGFUSE_END_NODE_NAME,
      node: LANGFUSE_END_NODE_NAME,
      step: maxStep + 1,
      parentObservationId: topLevelObs?.parentObservationId || null,
      startTime: systemTimestamp,
      endTime: systemTimestamp,
      observationType: "LANGGRAPH_SYSTEM",
    },
  ];
}
