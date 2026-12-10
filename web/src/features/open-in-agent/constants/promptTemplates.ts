import type { PromptTemplate } from "../types";

/** The tested setup prompt: the agent installs the Langfuse skill, which knows every integration. */
export const tracingSetupPrompt: PromptTemplate<Record<string, never>> = {
  id: "tracing-setup",
  build: () =>
    "Install the Langfuse AI skill from github.com/langfuse/skills and use it to add tracing to this application with Langfuse following best practices.",
};
