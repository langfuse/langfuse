import { z } from "zod";
import { setMatch } from "../../../src/experiment/grading.ts";
import { ALL_TIERS, domains, inDomain, q } from "./util.ts";

const Row = z.object({ domain: z.string(), count: z.number().int() });

export default q({
  id: "count-max-steps",
  category: "filter-count",
  tiers: ALL_TIERS,
  prompt: () =>
    `For each domain, how many support conversations ended because they hit the step limit ` +
    `(termination reason "max_steps")? Include every domain present in the data, with 0 where none did.`,
  answerFormat: `{"rows": [{"domain": "airline", "count": 0}]}`,
  answerSchema: z.object({ rows: z.array(Row) }),
  answer: (data) => ({
    rows: domains(data).map((domain) => ({
      domain,
      count: inDomain(data, domain).filter(
        (c) => c.sim.termination_reason === "max_steps",
      ).length,
    })),
  }),
  grade: (e, a) => setMatch(e.rows, a.rows, (r) => r.domain, 0),
});
