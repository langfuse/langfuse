import { z } from "zod";
import { tolerant } from "../../../src/experiment/grading.ts";
import { agentLlmCalls, groupBy } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

export default q({
  id: "top-output-tokens-model",
  category: "aggregate",
  tiers: ALL_TIERS,
  prompt: () =>
    `Which agent model produced the most output (completion) tokens in total across all of its ` +
    `generations, and how many output tokens was that?`,
  answerFormat: `{"agentModel": "model-a", "outputTokens": 123456}`,
  answerSchema: z.object({ agentModel: z.string(), outputTokens: z.number() }),
  answer: (data) => {
    const totals = [
      ...groupBy(data.conversations, (c) => c.agentModel).entries(),
    ].map(([model, convs]) => ({
      agentModel: model,
      outputTokens: convs
        .flatMap(agentLlmCalls)
        .reduce((s, g) => s + g.completionTokens, 0),
    }));
    return totals.sort((a, b) => b.outputTokens - a.outputTokens)[0]!;
  },
  grade: tolerant,
});
