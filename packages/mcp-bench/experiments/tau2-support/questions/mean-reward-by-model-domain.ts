import { z } from "zod";
import { setMatch } from "../../../src/experiment/grading.ts";
import { groupBy, mean, reward, round } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

const Row = z.object({
  agentModel: z.string(),
  domain: z.string(),
  meanReward: z.number(),
  conversations: z.number().int(),
});

export default q({
  id: "mean-reward-by-model-domain",
  category: "scores",
  tiers: ALL_TIERS,
  prompt: () =>
    `Using the "reward" score, what is the mean reward for each combination of agent model and ` +
    `domain, and how many scored conversations does each combination have?`,
  answerFormat: `{"rows": [{"agentModel": "model-a", "domain": "airline", "meanReward": 0.5, "conversations": 10}]}`,
  answerSchema: z.object({ rows: z.array(Row) }),
  answer: (data) => ({
    rows: [
      ...groupBy(
        data.conversations.filter((c) => reward(c) !== undefined),
        (c) => `${c.agentModel}|${c.domain}`,
      ).values(),
    ].map((convs) => ({
      agentModel: convs[0]!.agentModel,
      domain: convs[0]!.domain,
      meanReward: round(mean(convs.map((c) => reward(c)!))),
      conversations: convs.length,
    })),
  }),
  grade: (e, a) => {
    const key = (r: { agentModel: string; domain: string }) =>
      `${r.agentModel}|${r.domain}`;
    const counts = (rows: z.infer<typeof Row>[]) =>
      rows.map((r) => ({ ...r, meanReward: undefined }));
    const means = (rows: z.infer<typeof Row>[]) =>
      rows.map((r) => ({ ...r, conversations: undefined }));
    // Counts must be exact; only the means get the default tolerance.
    const countResult = setMatch(counts(e.rows), counts(a.rows), key, 0);
    if (!countResult.correct) return countResult;
    return setMatch(means(e.rows), means(a.rows), key);
  },
});
