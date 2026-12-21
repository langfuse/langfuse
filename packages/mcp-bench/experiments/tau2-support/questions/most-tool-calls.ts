import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { agentToolCalls } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

export default q({
  id: "most-tool-calls",
  category: "aggregate",
  tiers: ALL_TIERS,
  prompt: () =>
    `Which support conversation has the most tool calls by the support agent? Give its tau2 ` +
    `simulation id and the number of agent tool calls. If several tie, pick the lexicographically smallest simulation id.`,
  answerFormat: `{"simulationId": "…", "toolCalls": 31}`,
  answerSchema: z.object({
    simulationId: z.string(),
    toolCalls: z.number().int(),
  }),
  answer: (data) => {
    const top = data.conversations
      .map((c) => ({
        simulationId: c.sim.id,
        toolCalls: agentToolCalls(c).length,
      }))
      .sort(
        (a, b) =>
          b.toolCalls - a.toolCalls ||
          (a.simulationId < b.simulationId ? -1 : 1),
      )[0]!;
    return top;
  },
  grade: exact,
});
