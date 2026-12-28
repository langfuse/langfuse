import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { groupBy, reward } from "../seed/facts.ts";
import { ALL_TIERS, inDomain, q } from "./util.ts";

export default q({
  id: "retail-tasks-multi-model",
  category: "cross-model",
  tiers: ALL_TIERS,
  prompt: () =>
    `In the retail domain, how many distinct task ids were solved (reward 1 in at least one trial) ` +
    `by two or more different agent models?`,
  answerFormat: `{"count": 7}`,
  answerSchema: z.object({ count: z.number().int() }),
  answer: (data) => {
    const byTask = groupBy(
      inDomain(data, "retail").filter((c) => reward(c) === 1),
      (c) => c.sim.task_id,
    );
    return {
      count: [...byTask.values()].filter(
        (cs) => new Set(cs.map((c) => c.agentModel)).size >= 2,
      ).length,
    };
  },
  grade: exact,
});
