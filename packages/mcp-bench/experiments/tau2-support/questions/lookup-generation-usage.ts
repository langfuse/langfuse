import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { agentLlmCalls } from "../seed/facts.ts";
import type { Tau2Data } from "../seed/types.ts";
import { ALL_TIERS, pick, q } from "./util.ts";

const ID = "lookup-generation-usage";
const target = (data: Tau2Data) =>
  pick(data, ID, (c) => agentLlmCalls(c).length >= 4);

export default q({
  id: ID,
  category: "lookup",
  tiers: ALL_TIERS,
  prompt: (data) =>
    `How many agent LLM calls (generations) does the support conversation with tau2 simulation id ` +
    `"${target(data).sim.id}" contain, and what are their total input and output token counts?`,
  answerFormat: `{"generations": 7, "inputTokens": 12345, "outputTokens": 678}`,
  answerSchema: z.object({
    generations: z.number().int(),
    inputTokens: z.number().int(),
    outputTokens: z.number().int(),
  }),
  answer: (data) => {
    const calls = agentLlmCalls(target(data));
    return {
      generations: calls.length,
      inputTokens: calls.reduce((s, c) => s + c.promptTokens, 0),
      outputTokens: calls.reduce((s, c) => s + c.completionTokens, 0),
    };
  },
  grade: exact,
});
