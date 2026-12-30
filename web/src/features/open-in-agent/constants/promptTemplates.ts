import type { PromptTemplate } from "../types";

/** The tested setup prompt: the agent installs the Langfuse skill, which knows every integration. */
export const tracingSetupPrompt: PromptTemplate<Record<string, never>> = {
  id: "tracing-setup",
  build: () =>
    "Install the Langfuse AI skill from github.com/langfuse/skills and use it to add tracing to this application with Langfuse following best practices.",
};

/** Sessions' empty state: the traces exist, none carry a session id. */
export const addSessionIdPrompt: PromptTemplate<Record<string, never>> = {
  id: "add-session-id",
  build: () =>
    "Install the Langfuse AI skill from github.com/langfuse/skills if it isn't installed, and use it to add a session id to this application's traces.",
};

/** Users' empty state: the traces exist, none carry a user id. */
export const addUserIdPrompt: PromptTemplate<Record<string, never>> = {
  id: "add-user-id",
  build: () =>
    "Install the Langfuse AI skill from github.com/langfuse/skills if it isn't installed, and use it to add a user id to this application's traces.",
};
