import type { ProcessInputStepArgs, Processor } from "@mastra/core/processors";

const FINAL_ANSWER_REPROMPT_PREFIX =
  "Your previous step ended without a reply to the user, and your reasoning is not shown to them.";
const FINAL_ANSWER_REPROMPT_WITHOUT_TOOLS = `${FINAL_ANSWER_REPROMPT_PREFIX} Tools are unavailable for this step. Write your final reply to the user now.`;
const FINAL_ANSWER_REPROMPT_WITH_TOOLS = `${FINAL_ANSWER_REPROMPT_PREFIX} Do not call any more tools. Write your final reply to the user now.`;

/** The fields of Mastra's `onIterationComplete` context this guard reads. */
type IterationOutcome = {
  isFinal: boolean;
  finishReason: string;
  text?: string;
  toolCalls?: unknown[];
};

type FinalAnswerRepromptKind = "empty-final-step" | "pause-turn";

/**
 * Gives a turn one more model step when the step that ends it has no visible
 * text. Each of the two cases below continues at most once per turn, so a
 * resent `pause_turn` can still be followed by a final-answer re-prompt.
 *
 * - An empty `end_turn` or a reasoning-only reply finishes with `stop` and no
 *   tool calls. The next step gets a continuation signal, with tools off when
 *   `disableTools` is set; providers that cannot keep the tool history under
 *   `toolChoice: "none"` get the signal alone.
 * - A `pause_turn` after a provider-executed tool, such as tool search, also
 *   finishes with `stop`, but with only those tool calls: client tool calls
 *   keep the loop going. Anthropic expects that step resent as it is, so the
 *   next step gets no signal and keeps its tools.
 *
 * Approval and questionnaire pauses suspend the loop before
 * `onIterationComplete` runs. Errors, tripwires, refusals and aborts finish
 * with other reasons. Mastra ignores the continuation once `maxSteps` is
 * reached.
 */
export function createFinalAnswerReprompt(params: {
  signal?: AbortSignal;
  disableTools: boolean;
  onReprompt?: (kind: FinalAnswerRepromptKind) => void;
}) {
  const used = new Set<FinalAnswerRepromptKind>();
  let pending: FinalAnswerRepromptKind | undefined;

  const processor = {
    id: "final-answer-reprompt" as const,
    async processInputStep({ sendSignal }: ProcessInputStepArgs) {
      const kind = pending;
      pending = undefined;
      if (kind !== "empty-final-step") {
        return;
      }

      await sendSignal?.({
        type: "reactive",
        tagName: "final_answer_reprompt",
        contents: params.disableTools
          ? FINAL_ANSWER_REPROMPT_WITHOUT_TOOLS
          : FINAL_ANSWER_REPROMPT_WITH_TOOLS,
        attributes: { reason: kind },
      });
      return params.disableTools ? { toolChoice: "none" as const } : undefined;
    },
  } satisfies Processor<"final-answer-reprompt">;

  return {
    processor,
    onIterationComplete(
      outcome: IterationOutcome,
    ): { continue: true } | undefined {
      if (
        params.signal?.aborted ||
        !outcome.isFinal ||
        outcome.finishReason !== "stop" ||
        (outcome.text ?? "").trim() !== ""
      ) {
        return undefined;
      }

      const kind: FinalAnswerRepromptKind =
        (outcome.toolCalls?.length ?? 0) > 0
          ? "pause-turn"
          : "empty-final-step";
      if (used.has(kind)) {
        return undefined;
      }

      used.add(kind);
      pending = kind;
      params.onReprompt?.(kind);
      return { continue: true };
    },
  };
}
