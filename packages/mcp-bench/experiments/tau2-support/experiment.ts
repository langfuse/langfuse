import type { Experiment } from "../../src/experiment/types.ts";
import { questions } from "./questions/index.ts";
import { cohortHash, selectCohort } from "./seed/cohort.ts";
import { buildSeedPayload } from "./seed/map.ts";
import {
  loadAllConversations,
  TAU2_COMMIT,
  TAU2_FILES,
  TAU2_REPO,
  TAU2_RESULTS_DIR,
} from "./seed/source.ts";
import type { Tau2Data } from "./seed/types.ts";

const experiment: Experiment<Tau2Data> = {
  id: "tau2-support",
  description:
    "Customer-support agent conversations from tau2-bench (airline, retail, telecom) seeded as traces, generations, tool calls and scores. Tests observation lookup, filtering, metrics and score queries over MCP.",
  version: 1,
  dataProject: "mcp-bench-tau2-support",
  focus: ["observations", "metrics", "scores"],
  tiers: ["tiny", "small", "medium", "full"],
  context: [
    "The Langfuse project holds customer-support conversations exported from tau2-bench.",
    "In each conversation an LLM support agent helps a simulated customer (also an LLM) in one domain: airline, retail or telecom.",
    "",
    "How the data is modelled:",
    '- One trace named "support-conversation" per conversation. Its root observation (type agent) carries the',
    "  metadata domain, agent_model, user_model, task_id, trial, termination_reason and tau2_simulation_id,",
    '  the tags [<domain>, <agent model>], the environment "tau2-bench", and as input the full message list.',
    '- Session id "<agent model>/<domain>/task-<task id>" groups the trials of one task by one agent model.',
    '- One generation named "agent-llm-call" per agent LLM call, with model name, input/output tokens and cost in USD.',
    "- One tool observation per tool call by the support agent, named after the tool, with the arguments as input",
    "  and the tool result as output. Failed calls have level ERROR.",
    '- Trace scores: "reward" (0 or 1, overall task success), "db_check" (0 or 1, final database state correct),',
    '  "action_checks" (0 to 1, share of expected agent actions taken).',
    "- The simulated customer's messages, and in telecom the customer's own device tool calls, appear only in the",
    "  trace input, never as separate observations.",
  ].join("\n"),
  source: () => ({
    repo: TAU2_REPO,
    commit: TAU2_COMMIT,
    dir: TAU2_RESULTS_DIR,
    files: TAU2_FILES.map((f) => ({ name: f.name, sha256: f.sha256 })),
    licence: "MIT",
  }),
  load: async (tier, log) => ({
    conversations: selectCohort(await loadAllConversations(log), tier),
  }),
  cohortHash: (data) => cohortHash(data.conversations),
  buildSeed: (data, ctx) => buildSeedPayload(data.conversations, ctx),
  questions,
};

export default experiment;
