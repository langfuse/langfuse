import type { Processor } from "@mastra/core/processors";
import type { InAppAgentLanguageModel } from "./model";

type ModelStream = Awaited<
  ReturnType<InAppAgentLanguageModel["doStream"]>
>["stream"];
type Part = ModelStream extends ReadableStream<infer T> ? T : never;

function isValidJson(input: string): boolean {
  try {
    JSON.parse(input);
    return true;
  } catch {
    return false;
  }
}

export function createToolInputRetry() {
  let retryMessage: string | undefined;

  const processor = {
    id: "halo-tool-input-retry",
    async processOutputStep({ abort, messageList }) {
      if (retryMessage) {
        const message = retryMessage;
        retryMessage = undefined;
        abort(message, { retry: true });
      }
      return messageList;
    },
  } satisfies Processor;

  return {
    processor,
    createStreamGuard() {
      retryMessage = undefined;
      const pendingInputs = new Map<string, string[]>();
      // Keep the whole step's local calls from executing or appearing in the
      // transcript until we know we won't retry the step.
      const toolParts: Part[] = [];
      let invalidInput = false;

      return new TransformStream<Part, Part>({
        transform(part, controller) {
          if (part.type === "tool-input-start" && !part.providerExecuted) {
            pendingInputs.set(part.id, []);
            toolParts.push(part);
            return;
          }
          if (
            part.type === "tool-input-delta" ||
            part.type === "tool-input-end"
          ) {
            const input = pendingInputs.get(part.id);
            if (input) {
              if (part.type === "tool-input-delta") input.push(part.delta);
              toolParts.push(part);
              return;
            }
          }
          if (part.type === "tool-call" && !part.providerExecuted) {
            // Some providers emit {} after streaming only part of a JSON object.
            const streamedInput = /^\{\s*\}$/.test(part.input.trim())
              ? pendingInputs.get(part.toolCallId)?.join("").trim()
              : undefined;
            pendingInputs.delete(part.toolCallId);
            if (
              !isValidJson(part.input) ||
              (streamedInput && !isValidJson(streamedInput))
            ) {
              invalidInput = true;
              return;
            }
            toolParts.push(part);
            return;
          }
          if (
            part.type === "finish" &&
            part.finishReason.unified !== "error" &&
            part.finishReason.unified !== "content-filter"
          ) {
            if (invalidInput || pendingInputs.size > 0) {
              retryMessage =
                part.finishReason.unified === "length"
                  ? "Your tool arguments were cut off at the model output limit. Retry with a smaller payload or split the operation if the tool supports it."
                  : "Your tool arguments were incomplete or invalid JSON. Retry with a complete JSON object.";
            } else {
              for (const chunk of toolParts) controller.enqueue(chunk);
            }
          }
          controller.enqueue(part);
        },
      });
    },
  };
}
