import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { agentCost, agentToolCalls, reward } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

export default q({
  id: "expensive-failure-last-tool",
  category: "multi-step",
  tiers: ALL_TIERS,
  prompt: () =>
    `Among conversations with a reward score of 0, find the one with the highest total agent LLM cost. ` +
    `What is its tau2 simulation id, and what was the name of the last tool call by the support agent ` +
    `in it that did not fail? Use null if none succeeded.`,
  answerFormat: `{"simulationId": "…", "lastSuccessfulTool": "some_tool"}`,
  answerSchema: z.object({
    simulationId: z.string(),
    lastSuccessfulTool: z.string().nullable(),
  }),
  answer: (data) => {
    const failed = data.conversations
      .filter((c) => reward(c) === 0)
      .sort(
        (a, b) => agentCost(b) - agentCost(a) || (a.sim.id < b.sim.id ? -1 : 1),
      );
    const top = failed[0];
    if (!top) throw new Error("no reward-0 conversation in cohort");
    const ok = agentToolCalls(top).filter((t) => !t.error);
    return {
      simulationId: top.sim.id,
      lastSuccessfulTool: ok.at(-1)?.name ?? null,
    };
  },
  grade: exact,
});
