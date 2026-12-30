import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { groupBy, reward, sessionId } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

export default q({
  id: "inconsistent-sessions",
  category: "scores",
  tiers: ALL_TIERS,
  prompt: () =>
    `Sessions group the trials of one task run by one agent model in one domain. How many sessions ` +
    `contain both a conversation with reward 1 and a conversation with reward 0?`,
  answerFormat: `{"count": 3}`,
  answerSchema: z.object({ count: z.number().int() }),
  answer: (data) => ({
    count: [...groupBy(data.conversations, sessionId).values()].filter((cs) => {
      const rewards = new Set(cs.map(reward));
      return rewards.has(0) && rewards.has(1);
    }).length,
  }),
  grade: exact,
});
