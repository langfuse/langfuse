import type { AgentId } from "../../config/flags.ts";
import { claudeCode } from "./claude-code.ts";
import { codex } from "./codex.ts";
import type { AgentAdapter } from "./types.ts";

export const agents: Record<AgentId, AgentAdapter> = {
  "claude-code": claudeCode,
  codex,
};
