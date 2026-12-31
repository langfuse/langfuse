import { z } from "zod";
import { InvalidRequestError } from "@langfuse/shared";
import { defineTool } from "../../core/define-tool";
import { runMcpTool } from "../../core/run-mcp-tool";
import { createTaskResult } from "../../core/tasks";
import { startHaloTurn } from "./haloRuns";
import { haloTaskKind } from "./tasks";

/** Mirrors the limit of a message typed into Halo's chat. */
const MAX_PROMPT_LENGTH = 32_000;

const AskHaloInput = z.object({
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(MAX_PROMPT_LENGTH)
    .describe(
      "What to ask Halo, in full sentences. Include IDs, names and time ranges you already know.",
    ),
  conversationId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Continue this Halo conversation, as a completed task's result names it, instead of starting a new one. Its previous turn must have finished.",
    ),
});

const [definition, handleAskHalo] = defineTool({
  name: "askHalo",
  action: "project:read",
  description: [
    "Ask Halo, Langfuse's AI agent, to investigate this project: it reads traces, observations, scores, sessions, prompts, datasets and metrics, and answers with findings. Use it for open questions that need many queries, such as 'why did latency regress yesterday'; for a single known lookup, call the specific tool instead.",
    "Halo takes from a few seconds to several minutes, so this returns a task: poll it with tasks/get and stop it with tasks/cancel. The completed task's result holds Halo's reply and the conversationId to continue with.",
    "Halo runs as the API key's user, in a conversation that appears in their Halo chats in Langfuse. It needs a key with full project access. Halo asks before it changes anything; the user approves in Langfuse.",
  ].join("\n\n"),
  baseSchema: AskHaloInput,
  inputSchema: AskHaloInput,
  handler: async (input, context, request) =>
    runMcpTool({
      spanName: "mcp.halo.ask",
      context,
      fn: async () => {
        const { runId } = await startHaloTurn({
          context,
          prompt: input.prompt,
          conversationId: input.conversationId,
        });
        const task = await createTaskResult({
          context,
          request,
          kind: haloTaskKind,
          ref: runId,
        });
        // Unreachable while askHalo is offered only to clients with tasks.
        if (!task) {
          throw new InvalidRequestError(
            "askHalo requires the MCP tasks extension.",
          );
        }
        return task;
      },
    }),
  annotations: {
    title: "Ask Halo",
    readOnlyHint: false,
    destructiveHint: false,
    openWorldHint: false,
  },
});

/** Halo answers only as a task, so clients without the tasks extension do not see it. */
export const askHaloTool: typeof definition = {
  ...definition,
  isAvailable: (context) => context.clientDeclaresTasks === true,
};
export { handleAskHalo };
