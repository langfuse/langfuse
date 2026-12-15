import { toolResultOutput } from "../../utils/normalized-io/core/normalize/message-parts/tool-results";
import type {
  NormalizedMessage,
  ToolCallPart,
  ToolResultContentPart,
} from "../../utils/normalized-io";
import type { ThreadMessage } from "./types";
import {
  addContributor,
  type ThreadState,
  type TranscriptObservation,
} from "./threads";

type ToolResponse = {
  message: ThreadMessage;
  /** One-based position among the responses attached to the same message. */
  position: number;
};

type Call = {
  part: ToolCallPart;
  thread: ThreadState;
  message: ThreadMessage;
  response?: ToolResponse;
  fromTool?: boolean;
};
type ToolStatus = NonNullable<ThreadMessage["toolStatus"]>;
type Part = NormalizedMessage["parts"][number];
const key = (traceId: string, id: string) => JSON.stringify([traceId, id]);

export type ToolCallRegistry = ReturnType<typeof createToolCallRegistry>;

export function createToolCallRegistry() {
  const calls = new Map<string, Call>();
  const callsByThread = new WeakMap<ThreadState, Map<string, Call[]>>();
  const pending = new Map<string, { calls: Call[]; next: number }>();
  const responseTails = new WeakMap<ThreadMessage, ToolResponse>();
  const statusExecutions: {
    call: Call;
    previousResponse: ToolResponse | undefined;
    status: ToolStatus;
  }[] = [];

  function register(
    observation: TranscriptObservation,
    part: ToolCallPart,
    thread: ThreadState,
    message: ThreadMessage,
  ) {
    const id = part.toolCallId
      ? key(observation.traceId, part.toolCallId)
      : undefined;
    if (id && calls.has(id)) return;

    const call: Call = { part, thread, message };
    if (id) calls.set(id, call);
    if (part.toolCallId) {
      if (!callsByThread.has(thread)) callsByThread.set(thread, new Map());
      const threadCalls = callsByThread.get(thread)!;
      const matches = threadCalls.get(part.toolCallId) ?? [];
      matches.push(call);
      threadCalls.set(part.toolCallId, matches);
    }
    const name = key(observation.traceId, part.toolName);
    if (!pending.has(name)) pending.set(name, { calls: [], next: 0 });
    pending.get(name)!.calls.push(call);
  }

  function setResponse(
    call: Call,
    observation: TranscriptObservation,
    parts: NormalizedMessage["parts"],
  ) {
    const fromTool = observation.type === "TOOL";
    if (call.response && (!fromTool || call.fromTool)) return;

    const response: ThreadMessage = {
      role: "tool",
      source: "output",
      parts,
      observationId: observation.id,
      traceId: observation.traceId,
      startTime: observation.startTime,
      endTime: observation.endTime,
    };
    if (call.response) Object.assign(call.response.message, response);
    else {
      const tail = responseTails.get(call.message);
      const anchor = tail?.message ?? call.message;
      call.thread.messages.splice(
        call.thread.messages.indexOf(anchor) + 1,
        0,
        response,
      );
      call.response = {
        message: response,
        position: (tail?.position ?? 0) + 1,
      };
      responseTails.set(call.message, call.response);
    }
    call.fromTool = fromTool;
    addContributor(call.thread, observation);
  }

  /**
   * Resolve which tool results of one generation belong to registered calls
   * before any of its messages is emitted.
   */
  function forGeneration(
    thread: ThreadState,
    observation: TranscriptObservation,
    input: NormalizedMessage[],
    output: NormalizedMessage[],
  ) {
    // Input results of a resolved call; output results resolve on attach.
    const claimed = new Map<Part, Call | undefined>();

    // Reused IDs need complete, ordered call history to disambiguate results.
    const totals = new Map<string, number>();
    for (const message of input) {
      for (const part of message.parts) {
        if (part.type === "tool-call" && part.toolCallId)
          totals.set(part.toolCallId, (totals.get(part.toolCallId) ?? 0) + 1);
      }
    }
    const occurrences = new Map<string, number>();
    const threadCalls = callsByThread.get(thread);
    for (const message of input) {
      for (const part of message.parts) {
        if (part.type === "tool-call" && part.toolCallId)
          occurrences.set(
            part.toolCallId,
            (occurrences.get(part.toolCallId) ?? 0) + 1,
          );
        if (part.type !== "tool-result" || !part.toolCallId) continue;

        const matches = threadCalls?.get(part.toolCallId);
        const total = totals.get(part.toolCallId) ?? 0;
        const occurrence = occurrences.get(part.toolCallId) ?? 0;

        let call: Call | undefined;
        if (matches?.length === 1 && total <= 1) {
          call = matches[0];
        } else if (matches && total === matches.length && occurrence > 0) {
          call = matches[occurrence - 1];
        } else {
          call = undefined;
        }

        if (call) claimed.set(part, call);
      }
    }

    // Output results attach to calls registered earlier, including by a
    // preceding part of the same generation's output.
    const outputCallIds = new Set<string>();
    for (const message of output) {
      for (const part of message.parts) {
        if (part.type === "tool-call" && part.toolCallId)
          outputCallIds.add(part.toolCallId);
        if (
          part.type === "tool-result" &&
          part.toolCallId &&
          (outputCallIds.has(part.toolCallId) ||
            calls.has(key(observation.traceId, part.toolCallId)))
        )
          claimed.set(part, undefined);
      }
    }

    return {
      claims: (part: Part) => claimed.has(part),
      /** Register an emitted output's tool calls as anchors for their responses. */
      register(message: ThreadMessage) {
        if (message.source !== "output") return;

        for (const part of message.parts) {
          if (part.type === "tool-call")
            register(observation, part, thread, message);
        }
      },
      attach(results: Part[]) {
        for (const part of results) {
          if (part.type !== "tool-result" || !part.toolCallId) continue;

          const call =
            claimed.get(part) ??
            calls.get(key(observation.traceId, part.toolCallId));
          if (call) setResponse(call, observation, [part]);
        }
      },
    };
  }

  function attachToolOutput(
    observation: TranscriptObservation,
    output: NormalizedMessage[],
  ) {
    const parts = output.flatMap((message) => message.parts);
    const statusOnly = parts.length === 0;
    if (
      statusOnly &&
      observation.level !== "ERROR" &&
      observation.level !== "WARNING" &&
      !observation.statusMessage
    )
      return;

    let hasId = false;
    for (const part of parts) {
      if (part.type !== "tool-result" || !part.toolCallId) continue;
      hasId = true;
      const call = calls.get(key(observation.traceId, part.toolCallId));
      if (call) setResponse(call, observation, [part]);
    }
    if (hasId) return;
    if (!observation.name) return;

    const queue = pending.get(key(observation.traceId, observation.name));
    if (!queue) return;
    while (queue.calls[queue.next]?.fromTool) queue.next++;
    // Without result IDs, assume execution order matches same-name call order.
    const call = queue.calls[queue.next];
    if (!call) return;
    queue.next++;
    if (statusOnly) {
      statusExecutions.push({
        call,
        previousResponse: responseTails.get(call.message),
        status: {
          observationId: observation.id,
          placeholder: {
            type: "tool-result",
            toolCallId: call.part.toolCallId,
            toolName: call.part.toolName,
            output: { type: "json", value: null },
            isError: observation.level === "ERROR",
          },
        },
      });
      return;
    }
    // Already-normalized results retain their output; ordinary content belongs
    // to the matched execution. Mixed call/result siblings remain separate parts.
    if (parts.length === 1 && parts[0]!.type === "tool-result") {
      setResponse(call, observation, [
        {
          ...parts[0]!,
          toolCallId: call.part.toolCallId,
          toolName: call.part.toolName,
        },
      ]);
    } else if (
      parts.every(
        (part): part is ToolResultContentPart =>
          part.type !== "tool-call" && part.type !== "tool-result",
      )
    ) {
      setResponse(call, observation, [
        {
          type: "tool-result",
          toolCallId: call.part.toolCallId,
          toolName: call.part.toolName,
          output: toolResultOutput(parts, parts),
        },
      ]);
    } else {
      setResponse(call, observation, parts);
    }
  }

  function attachStatuses() {
    const recoveredResponses = new WeakMap<ThreadMessage, ToolResponse>();
    for (const { call, previousResponse, status } of statusExecutions) {
      const recovered = recoveredResponses.get(call.message);
      if (call.response) {
        if (!call.fromTool) call.response.message.toolStatus = status;
        if (call.response.position > (recovered?.position ?? 0)) {
          recoveredResponses.set(call.message, call.response);
        }
        continue;
      }
      // A later replay can fill an earlier status slot. Project the remaining
      // placeholder after that result and any responses already at its anchor.
      const responseAnchor =
        recovered && recovered.position > (previousResponse?.position ?? 0)
          ? recovered
          : previousResponse;
      const anchor = responseAnchor?.message ?? call.message;
      if (!anchor.pendingToolStatuses) anchor.pendingToolStatuses = [];
      anchor.pendingToolStatuses.push(status);
    }
  }

  return { forGeneration, attachToolOutput, attachStatuses };
}
