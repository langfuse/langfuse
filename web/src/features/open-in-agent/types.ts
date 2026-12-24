export type { AgentTool } from "@/src/components/design-system/OpenInAgentButton/OpenInAgentButton";

/** A prompt with a stable id, built from the values it names. */
export type PromptTemplate<Vars> = {
  id: string;
  build: (vars: Vars) => string;
};
