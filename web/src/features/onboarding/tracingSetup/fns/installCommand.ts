import { CODING_AGENTS } from "../constants/codingAgents";
import type { CodingAgent } from "../types";

/** installCommand is the agent's install commands to run, one per line; empty when the install is a file edit only. */
export function installCommand(agent: CodingAgent): string {
  return CODING_AGENTS[agent].install.blocks
    .filter((block) => !block.file)
    .map((block) => block.code)
    .join("\n");
}
