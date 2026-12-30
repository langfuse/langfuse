import type { AgentTool } from "./types";

export type OpenInAgentEventMap = {
  "onboarding:tracing_agent_prompt_open_in_clicked": {
    projectId: string;
    toolName: AgentTool;
    promptId: string;
    isRemembered: boolean;
  };
};
