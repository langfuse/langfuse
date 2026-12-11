import { z } from "zod";
import { tolerant } from "../../../src/experiment/grading.ts";
import { dbReward, groupBy, round } from "../seed/facts.ts";
import { ALL_TIERS, q } from "./util.ts";

export default q({
  id: "lowest-db-pass-domain",
  category: "scores",
  tiers: ALL_TIERS,
  prompt: () =>
    `The "db_check" score is 1 when the final database state was correct and 0 otherwise. ` +
    `Which domain has the lowest db_check pass rate (share of db_check-scored conversations with value 1), and what is that rate? ` +
    `If domains tie, pick the alphabetically first.`,
  answerFormat: `{"domain": "retail", "passRate": 0.42}`,
  answerSchema: z.object({ domain: z.string(), passRate: z.number() }),
  answer: (data) => {
    const rates = [
      ...groupBy(
        data.conversations.filter((c) => dbReward(c) !== undefined),
        (c) => c.domain,
      ).entries(),
    ].map(([domain, convs]) => ({
      domain,
      passRate: round(
        convs.filter((c) => dbReward(c) === 1).length / convs.length,
      ),
    }));
    const lowest = rates.sort(
      (a, b) => a.passRate - b.passRate || a.domain.localeCompare(b.domain),
    )[0];
    if (!lowest) throw new Error("No db_check scores in this tier.");
    return lowest;
  },
  grade: tolerant,
});
