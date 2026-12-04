import type { Thread, ThreadMessage, Turn } from "./types";

/** A transcript message as eval variable paths and code evaluators see it. */
type EvalVariableMessage = Pick<ThreadMessage, "role" | "parts">;

export type CodeEvalTraceThread = { messages: EvalVariableMessage[] };

/** Stored JSON, so a thread may lack either message list. */
type StoredThread = Partial<Pick<Thread, "conversationHistory">> & {
  currentTurn?: Partial<Pick<Turn, "messages">>;
};

/**
 * Stored threads as evaluators read them: one history-first `messages` list
 * per thread with only `role` and `parts`; anything else passes through.
 */
export function toEvalVariables(threads: unknown) {
  if (!Array.isArray(threads)) return threads;
  return (threads as StoredThread[]).map((thread) => ({
    messages: [
      ...(thread.conversationHistory ?? []),
      ...(thread.currentTurn?.messages ?? []),
    ].flatMap(
      ({
        role,
        parts,
        toolStatus,
        pendingToolStatuses,
      }): EvalVariableMessage[] => [
        {
          role,
          parts:
            toolStatus && parts.length === 0 ? [toolStatus.placeholder] : parts,
        },
        ...(pendingToolStatuses ?? []).map(
          ({ placeholder }): EvalVariableMessage => ({
            role: "tool",
            parts: [placeholder],
          }),
        ),
      ],
    ),
  }));
}
