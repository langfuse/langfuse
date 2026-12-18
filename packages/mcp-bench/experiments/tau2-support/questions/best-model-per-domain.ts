import { z } from "zod";
import { setMatch } from "../../../src/experiment/grading.ts";
import { agentCost, mean, reward } from "../seed/facts.ts";
import { agentModels, ALL_TIERS, domains, inDomain, q } from "./util.ts";

const Row = z.object({ domain: z.string(), agentModel: z.string() });

export default q({
  id: "best-model-per-domain",
  category: "cross-model",
  tiers: ALL_TIERS,
  prompt: () =>
    `For each domain, which agent model has the highest mean reward score? If two models tie, ` +
    `pick the one with the lower total agent LLM cost in that domain, then the alphabetically first. ` +
    `Leave out domains with no reward scores.`,
  answerFormat: `{"rows": [{"domain": "airline", "agentModel": "model-a"}]}`,
  answerSchema: z.object({ rows: z.array(Row) }),
  answer: (data) => ({
    rows: domains(data).flatMap((domain) => {
      const stats = agentModels(data)
        .map((agentModel) => {
          const convs = inDomain(data, domain).filter(
            (c) => c.agentModel === agentModel && reward(c) !== undefined,
          );
          return {
            agentModel,
            n: convs.length,
            meanReward: mean(convs.map((c) => reward(c)!)),
            cost: convs.reduce((s, c) => s + agentCost(c), 0),
          };
        })
        .filter((s) => s.n > 0)
        .sort(
          (a, b) =>
            b.meanReward - a.meanReward ||
            a.cost - b.cost ||
            a.agentModel.localeCompare(b.agentModel),
        );
      return stats[0] ? [{ domain, agentModel: stats[0].agentModel }] : [];
    }),
  }),
  grade: (e, a) => setMatch(e.rows, a.rows, (r) => r.domain, 0),
});
