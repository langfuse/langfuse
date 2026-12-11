import { z } from "zod";

/** Subset of the tau2-bench results export we rely on. Unknown keys pass through. */
const ToolCall = z.object({
  id: z.string(),
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).nullish(),
  requestor: z.string().nullish(),
});

const Usage = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
});

export const Message = z.object({
  role: z.enum(["assistant", "user", "tool", "system"]),
  content: z.string().nullish(),
  tool_calls: z.array(ToolCall).nullish(),
  id: z.string().nullish(),
  requestor: z.string().nullish(),
  error: z.boolean().nullish(),
  turn_idx: z.number().nullish(),
  timestamp: z.string().nullish(),
  cost: z.number().nullish(),
  usage: Usage.nullish(),
});
export type Message = z.infer<typeof Message>;

const ActionCheck = z.object({
  action: z.object({ name: z.string() }).loose(),
  action_match: z.boolean().nullish(),
  action_reward: z.number().nullish(),
});

const RewardInfo = z
  .object({
    reward: z.number(),
    db_check: z
      .object({ db_match: z.boolean().nullish(), db_reward: z.number() })
      .nullish(),
    action_checks: z.array(ActionCheck).nullish(),
  })
  .loose();

const Simulation = z.object({
  id: z.string(),
  task_id: z.string(),
  trial: z.number(),
  start_time: z.string(),
  end_time: z.string(),
  duration: z.number(),
  termination_reason: z.string(),
  agent_cost: z.number().nullish(),
  user_cost: z.number().nullish(),
  reward_info: RewardInfo.nullish(),
  messages: z.array(Message),
});
type Simulation = z.infer<typeof Simulation>;

export const ResultsFile = z.object({
  info: z
    .object({
      agent_info: z.object({ llm: z.string() }).loose(),
      user_info: z.object({ llm: z.string() }).loose(),
      environment_info: z.object({ domain_name: z.string() }).loose(),
    })
    .loose(),
  simulations: z.array(Simulation),
});
export type ResultsFile = z.infer<typeof ResultsFile>;

/** A simulation plus the run context that only the file header carries. */
export interface Conversation {
  sim: Simulation;
  domain: string;
  agentModel: string;
  userModel: string;
  sourceFile: string;
}

export interface Tau2Data {
  conversations: Conversation[];
}
