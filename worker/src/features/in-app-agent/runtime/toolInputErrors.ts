import type { Processor } from "@mastra/core/processors";
import type { InAppAgentLanguageModel } from "./model";

type ModelStream = Awaited<
  ReturnType<InAppAgentLanguageModel["doStream"]>
>["stream"];
type Part = ModelStream extends ReadableStream<infer T> ? T : never;

export const TOOL_INPUT_PROCESSOR_RETRIES = 1;
export const TOOL_INPUT_RETRY_PROCESSOR_ID = "halo-tool-input-retry";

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
    id: TOOL_INPUT_RETRY_PROCESSOR_ID,
    async processOutputStep({ abort, messageList, retryCount }) {
      if (retryMessage) {
        const message = retryMessage;
        retryMessage = undefined;
        if (retryCount >= TOOL_INPUT_PROCESSOR_RETRIES) {
          abort(
            "I couldn't complete the tool call after retrying. Try asking for a smaller operation.",
          );
        }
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
      // A retry replaces the draft as well as its local tool calls.
      const heldParts: { part: Part; localTool: boolean }[] = [];
      let invalidInput = false;
      let blankToolInput = false;
      let finished = false;

      function holdToolInput(part: Part): boolean {
        if (part.type === "tool-input-start" && !part.providerExecuted) {
          pendingInputs.set(part.id, []);
        } else if (
          part.type === "tool-input-delta" ||
          part.type === "tool-input-end"
        ) {
          const input = pendingInputs.get(part.id);
          if (!input) return false;
          if (part.type === "tool-input-delta") input.push(part.delta);
        } else {
          return false;
        }
        heldParts.push({ part, localTool: true });
        return true;
      }

      function acceptToolCall(part: Extract<Part, { type: "tool-call" }>) {
        const rawInput = part.input.trim();
        const input = rawInput || "{}";
        if (rawInput === "") blankToolInput = true;
        // Some providers emit an empty object after streaming partial JSON.
        const streamedInput = /^\{\s*\}$/.test(input)
          ? pendingInputs.get(part.toolCallId)?.join("").trim()
          : undefined;
        pendingInputs.delete(part.toolCallId);
        if (
          !isValidJson(input) ||
          (streamedInput && !isValidJson(streamedInput))
        ) {
          invalidInput = true;
          return;
        }
        heldParts.push({ part: { ...part, input }, localTool: true });
      }

      function settleStep(
        part: Extract<Part, { type: "finish" }>,
        controller: TransformStreamDefaultController<Part>,
      ) {
        const reason = part.finishReason.unified;
        if (reason === "error" || reason === "content-filter") {
          // Failed or filtered responses must never execute buffered calls.
          for (const held of heldParts) {
            if (!held.localTool) controller.enqueue(held.part);
          }
          controller.enqueue(part);
          return;
        }
        if (
          !invalidInput &&
          pendingInputs.size === 0 &&
          !(reason === "length" && blankToolInput)
        ) {
          for (const held of heldParts) controller.enqueue(held.part);
          controller.enqueue(part);
          return;
        }
        retryMessage =
          reason === "length"
            ? "Your tool arguments were cut off at the model output limit. Retry with a smaller payload or split the operation if the tool supports it."
            : "Your tool arguments were incomplete or invalid JSON. Retry with a complete JSON object.";
        // The processor owns the retry decision. A length finish with no
        // released output would also trigger Mastra's empty-output error.
        controller.enqueue({
          ...part,
          finishReason: { ...part.finishReason, unified: "stop" },
        });
      }

      return new TransformStream<Part, Part>({
        transform(part, controller) {
          if (holdToolInput(part)) return;
          if (part.type === "tool-call" && !part.providerExecuted) {
            acceptToolCall(part);
            return;
          }
          if (part.type === "finish") {
            finished = true;
            settleStep(part, controller);
            heldParts.length = 0;
            return;
          }
          if (
            part.type.startsWith("text-") ||
            part.type.startsWith("reasoning-")
          ) {
            heldParts.push({ part, localTool: false });
            return;
          }
          controller.enqueue(part);
        },
        flush(controller) {
          if (finished) return;
          controller.enqueue({
            type: "error",
            error: new Error("The model stream ended without a finish event."),
          });
        },
      });
    },
  };
}
