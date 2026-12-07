import type { Question } from "../experiment/types.ts";

export interface PromptContext {
  experimentContext: string;
  window: { from: string; to: string };
}

/**
 * The full prompt for one attempt. The agent has no other context: a fresh
 * session per question, the Langfuse MCP server as its only tool source.
 */
export function buildPrompt<TData>(
  question: Question<TData>,
  data: TData,
  ctx: PromptContext,
): string {
  return [
    "You are answering a question about data stored in a Langfuse project.",
    "Use only the tools of the `langfuse` MCP server to look the data up; you have no other tools.",
    "Do not guess: compute the answer from the data you retrieve.",
    "",
    ctx.experimentContext,
    "",
    `All of the data has timestamps between ${ctx.window.from} and ${ctx.window.to}.`,
    "",
    "Question:",
    question.prompt(data),
    "",
    "When you are done, end your reply with exactly one fenced ```json code block containing only the answer,",
    "in this shape:",
    "```json",
    question.answerFormat,
    "```",
  ].join("\n");
}
