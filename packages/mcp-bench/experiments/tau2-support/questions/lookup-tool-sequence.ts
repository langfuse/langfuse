import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import { agentToolCalls } from "../seed/facts.ts";
import { ALL_TIERS, pick, q } from "./util.ts";

const ID = "lookup-tool-sequence";
const target = (data: Parameters<typeof pick>[0]) =>
  pick(data, ID, (c) => {
    const n = agentToolCalls(c).length;
    return n >= 3 && n <= 8;
  });

export default q({
  id: ID,
  category: "lookup",
  tiers: ALL_TIERS,
  prompt: (data) =>
    `For the support conversation with tau2 simulation id "${target(data).sim.id}", ` +
    `list the names of the tools the support agent called, in the order it called them ` +
    `(repeat a name if it was called more than once).`,
  answerFormat: `{"tools": ["first_tool", "second_tool"]}`,
  answerSchema: z.object({ tools: z.array(z.string()) }),
  answer: (data) => ({
    tools: agentToolCalls(target(data)).map((t) => t.name),
  }),
  grade: exact,
});
