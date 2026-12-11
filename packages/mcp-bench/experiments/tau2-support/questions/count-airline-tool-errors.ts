import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { agentToolCalls } from "../seed/facts.ts";
import { ALL_TIERS, inDomain, q } from "./util.ts";

export default q({
  id: "count-airline-tool-errors",
  category: "tool-errors",
  tiers: ALL_TIERS,
  prompt: () =>
    `How many tool calls made by the support agent failed (returned an error) across all ` +
    `conversations in the airline domain, and in how many distinct conversations did at least one fail?`,
  answerFormat: `{"failedCalls": 12, "conversations": 9}`,
  answerSchema: z.object({
    failedCalls: z.number().int(),
    conversations: z.number().int(),
  }),
  answer: (data) => {
    const perConv = inDomain(data, "airline").map(
      (c) => agentToolCalls(c).filter((t) => t.error).length,
    );
    return {
      failedCalls: perConv.reduce((a, b) => a + b, 0),
      conversations: perConv.filter((n) => n > 0).length,
    };
  },
  grade: exact,
});
