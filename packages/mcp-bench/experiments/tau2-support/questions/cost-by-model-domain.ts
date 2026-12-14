import { z } from "zod";
import { setMatch } from "../../../src/experiment/grading.ts";
import { agentCost, groupBy, round } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

const Row = z.object({
  agentModel: z.string(),
  domain: z.string(),
  totalCostUsd: z.number(),
});

export default q({
  id: "cost-by-model-domain",
  category: "aggregate",
  tiers: ALL_TIERS,
  prompt: () =>
    `What is the total agent LLM cost in USD (sum of the agent's generation costs) for each ` +
    `combination of agent model and domain? Return one row per combination that has conversations.`,
  answerFormat: `{"rows": [{"agentModel": "model-a", "domain": "retail", "totalCostUsd": 1.234567}]}`,
  answerSchema: z.object({ rows: z.array(Row) }),
  answer: (data) => ({
    rows: [
      ...groupBy(
        data.conversations,
        (c) => `${c.agentModel}|${c.domain}`,
      ).values(),
    ].map((convs) => ({
      agentModel: convs[0]!.agentModel,
      domain: convs[0]!.domain,
      totalCostUsd: round(convs.reduce((s, c) => s + agentCost(c), 0)),
    })),
  }),
  grade: (e, a) =>
    setMatch(e.rows, a.rows, (r) => `${r.agentModel}|${r.domain}`),
});
