import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import type { Tau2Data } from "../seed/types.ts";
import { agentModels, ALL_TIERS, q } from "./util.ts";

const PREFERRED = "o4-mini-2025-04-16";
const model = (data: Tau2Data) => {
  const models = agentModels(data);
  return models.includes(PREFERRED) ? PREFERRED : models[0]!;
};

export default q({
  id: "count-domain-model",
  category: "filter-count",
  tiers: ALL_TIERS,
  prompt: (data) =>
    `How many support conversations in the telecom domain were handled by agent model "${model(data)}"?`,
  answerFormat: `{"count": 42}`,
  answerSchema: z.object({ count: z.number().int() }),
  answer: (data) => ({
    count: data.conversations.filter(
      (c) => c.domain === "telecom" && c.agentModel === model(data),
    ).length,
  }),
  grade: exact,
});
