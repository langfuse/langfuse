import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { agentToolCalls } from "../seed/facts.ts";
import { ALL_TIERS, inDomain, q } from "./util.ts";

export default q({
  id: "telecom-top-failing-tool",
  category: "tool-errors",
  tiers: ALL_TIERS,
  prompt: () =>
    `In the telecom domain, which tool called by the support agent failed (returned an error) most often? ` +
    `Give the tool name, its number of failed calls, and the number of distinct conversations in which it failed. ` +
    `Break ties by more conversations, then by tool name alphabetically. Use null and zeros if no agent tool call failed.`,
  answerFormat: `{"tool": "some_tool", "failedCalls": 5, "conversations": 4}`,
  answerSchema: z.object({
    tool: z.string().nullable(),
    failedCalls: z.number().int(),
    conversations: z.number().int(),
  }),
  answer: (data) => {
    const stats = new Map<string, { calls: number; convs: Set<string> }>();
    for (const c of inDomain(data, "telecom")) {
      for (const t of agentToolCalls(c)) {
        if (!t.error) continue;
        let s = stats.get(t.name);
        if (!s) stats.set(t.name, (s = { calls: 0, convs: new Set() }));
        s.calls++;
        s.convs.add(c.sim.id);
      }
    }
    const best = [...stats.entries()].sort(
      ([an, a], [bn, b]) =>
        b.calls - a.calls || b.convs.size - a.convs.size || (an < bn ? -1 : 1),
    )[0];
    return best
      ? {
          tool: best[0],
          failedCalls: best[1].calls,
          conversations: best[1].convs.size,
        }
      : { tool: null, failedCalls: 0, conversations: 0 };
  },
  grade: exact,
});
