/** A coding tool that takes a prompt through a link and opens with it typed in. */
export type AgentTool = "cursor" | "claudeCode" | "claudeDesktop" | "codex";

/** A prompt with a stable id, built from the values it names. */
export type PromptTemplate<Vars> = {
  id: string;
  build: (vars: Vars) => string;
};
