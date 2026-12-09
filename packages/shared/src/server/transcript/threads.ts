import type { NormalizedMessage } from "../../utils/normalized-io";
import type { Thread, ThreadMessage } from "./types";
import type { OrderedObservation } from "./ordering";
import type { ToolCallRegistry } from "./tool-calls";
import { contributesToContinuity } from "./continuity";
import {
  prepareMessage,
  type MessageKeys,
  type PreparedMessage,
} from "./messages";
import {
  createMessageDeduplicator,
  findReplacedMedia,
  hasMedia,
} from "./replay";

export type TranscriptObservation = OrderedObservation & { traceId: string };

type Contributor = Pick<
  TranscriptObservation,
  "id" | "traceId" | "type" | "nestingLevel"
>;

export type ThreadState = {
  /** Display order; attached tool responses carry no comparison keys. */
  messages: (ThreadMessage & MessageKeys)[];
  /** Observations in the order they first contributed a message. */
  contributors: Contributor[];
  /** Enrichment added to replayed identity parts must not establish a turn boundary. */
  replayEnrichments: WeakSet<ThreadMessage>;
};

export const createThread = (): ThreadState => ({
  messages: [],
  contributors: [],
  replayEnrichments: new WeakSet(),
});

function attachedThreadToolCallCounts(messages: ThreadState["messages"]) {
  const attached = new Set<string>();
  for (const message of messages) {
    if (message.role !== "tool" || message.identityKey !== undefined) continue;
    for (const part of message.parts) {
      if (part.type === "tool-result" && part.toolCallId)
        attached.add(part.toolCallId);
    }
  }
  if (attached.size === 0) return undefined;

  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (const message of messages) {
    if (message.source !== "output") continue;
    for (const part of message.parts) {
      if (
        part.type !== "tool-call" ||
        !part.toolCallId ||
        !attached.has(part.toolCallId)
      )
        continue;
      const traceCall = JSON.stringify([message.traceId, part.toolCallId]);
      if (seen.has(traceCall)) continue;
      seen.add(traceCall);
      counts.set(part.toolCallId, (counts.get(part.toolCallId) ?? 0) + 1);
    }
  }
  return counts.size > 0 ? counts : undefined;
}

function stripAttachedToolResults(
  messages: ThreadState["messages"],
  input: PreparedMessage[],
  inputCallTotals: Map<string, number>,
): PreparedMessage[] {
  const callCounts = attachedThreadToolCallCounts(messages);
  if (!callCounts) return input;

  const occurrences = new Map<string, number>();
  let changed = false;
  const stripped = input.flatMap((message) => {
    const parts: NormalizedMessage["parts"] = [];
    for (const part of message.parts) {
      if (part.type === "tool-call" && part.toolCallId) {
        occurrences.set(
          part.toolCallId,
          (occurrences.get(part.toolCallId) ?? 0) + 1,
        );
      }
      if (part.type === "tool-result" && part.toolCallId) {
        const count = callCounts.get(part.toolCallId) ?? 0;
        const total = inputCallTotals.get(part.toolCallId) ?? 0;
        const occurrence = occurrences.get(part.toolCallId) ?? 0;
        if (count > 0 && total === count && occurrence > 0) {
          changed = true;
          continue;
        }
      }
      parts.push(part);
    }
    if (parts.length === 0) return [];
    if (parts.length === message.parts.length) return [message];
    return [prepareMessage({ ...message, parts })];
  });
  return changed ? stripped : input;
}

/**
 * Find the newest thread whose continuity-defining messages all appear in the
 * input. Falls back to matching historical media messages replaced in place by
 * non-media placeholders (and input messages whose attached tool results were
 * stripped when appended to the thread).
 */
export function findThread(threads: ThreadState[], input: PreparedMessage[]) {
  if (threads.length === 0) return undefined;

  const incoming = new Set(
    input.filter(contributesToContinuity).map((message) => message.identityKey),
  );
  const exact = threads.findLast(({ messages }) => {
    const defining = messages.filter(contributesToContinuity);
    return (
      defining.length > 0 &&
      defining.every((message) => incoming.has(message.identityKey))
    );
  });
  if (exact) return exact;

  const inputCallTotals = new Map<string, number>();
  for (const message of input) {
    for (const part of message.parts) {
      if (part.type === "tool-call" && part.toolCallId) {
        inputCallTotals.set(
          part.toolCallId,
          (inputCallTotals.get(part.toolCallId) ?? 0) + 1,
        );
      }
    }
  }

  return threads.findLast(({ messages }) => {
    const defining = messages.filter(contributesToContinuity);
    if (defining.length === 0) return false;
    const strippedInput = stripAttachedToolResults(
      messages,
      input,
      inputCallTotals,
    );
    const strippedIncoming =
      strippedInput === input
        ? incoming
        : new Set(
            strippedInput
              .filter(contributesToContinuity)
              .map((message) => message.identityKey),
          );
    const missing = defining.filter(
      (message) =>
        !incoming.has(message.identityKey) &&
        !strippedIncoming.has(message.identityKey),
    );
    if (missing.length === 0) return true;
    if (!missing.every(hasMedia)) return false;

    const replacedMedia = findReplacedMedia(messages, strippedInput);
    return missing.every((message) => replacedMedia.shown.has(message));
  });
}

/**
 * Append a generation's messages. The n-th input occurrence of a key repeats
 * the n-th message the thread already shows with that key. If only enrichment
 * differs, retain the new enrichment at its arrival position. Other inputs and
 * all outputs are emitted. Registered tool results attach to their calls.
 */
export function append(
  thread: ThreadState,
  observation: TranscriptObservation,
  input: PreparedMessage[],
  output: PreparedMessage[],
  toolCalls: ToolCallRegistry,
) {
  const calls = toolCalls.forGeneration(thread, observation, input, output);
  // Strip claimed tool results first so replay deduplication compares the same
  // continuity positions stored on the thread.
  const entries = [...input, ...output].map((message) => {
    const results: NormalizedMessage["parts"] = [];
    const parts: NormalizedMessage["parts"] = [];
    for (const part of message.parts) {
      (calls.claims(part) ? results : parts).push(part);
    }
    let remaining: PreparedMessage | undefined;
    if (parts.length > 0) {
      remaining =
        results.length > 0 ? prepareMessage({ ...message, parts }) : message;
    }
    return { message, results, remaining };
  });

  const deduplicate = createMessageDeduplicator(
    thread.messages,
    entries
      .slice(0, input.length)
      .flatMap(({ remaining }) => (remaining ? [remaining] : [])),
  );

  for (const { message, results, remaining } of entries) {
    if (remaining) {
      const retained = deduplicate(remaining);
      if (retained) {
        const emitted: ThreadMessage & MessageKeys = {
          ...message,
          parts: retained.parts,
          identityKey: retained.identityKey,
          enrichmentKey: retained.enrichmentKey,
          observationId: observation.id,
          traceId: observation.traceId,
          startTime: observation.startTime,
          endTime: observation.endTime,
        };
        thread.messages.push(emitted);
        if (retained.isEnrichment) thread.replayEnrichments.add(emitted);
        addContributor(thread, observation);
        calls.register(emitted);
      }
    }
    calls.attach(results);
  }
}

export function addContributor(
  thread: ThreadState,
  observation: TranscriptObservation,
) {
  if (
    !thread.contributors.some(
      ({ id, traceId }) =>
        id === observation.id && traceId === observation.traceId,
    )
  ) {
    thread.contributors.push({
      id: observation.id,
      traceId: observation.traceId,
      type: observation.type,
      nestingLevel: observation.nestingLevel,
    });
  }
}

/** Split a thread into replayed history and the turn the last trace added. */
export function splitTurn({
  messages,
  contributors,
  replayEnrichments,
}: ThreadState): Thread {
  // Earlier traces are history; the last contributing trace is the current turn.
  const currentTraceId = contributors.at(-1)?.traceId;
  const traceStart =
    messages.findLastIndex(({ traceId }) => traceId !== currentTraceId) + 1;
  // Within it, input replayed before the first output is history up to the
  // previous turn's last assistant or tool message.
  const trace = messages.slice(traceStart);
  const firstOutput = trace.findIndex(({ source }) => source === "output");
  const replayed = trace.slice(0, firstOutput === -1 ? undefined : firstOutput);
  let turnStart =
    traceStart +
    replayed.findLastIndex(
      (message) =>
        (message.role === "assistant" || message.role === "tool") &&
        !replayEnrichments.has(message),
    ) +
    1;
  while (
    turnStart < messages.length &&
    replayEnrichments.has(messages[turnStart]!)
  )
    turnStart++;
  const current = messages.slice(turnStart);
  const currentContributors = contributors.filter(({ id, traceId }) =>
    current.some(
      (message) => message.observationId === id && message.traceId === traceId,
    ),
  );
  const firstGeneration = currentContributors.find(
    ({ type }) => type === "GENERATION",
  );
  return {
    conversationHistory: messages
      .slice(0, turnStart)
      .map(
        ({
          identityKey: _identityKey,
          enrichmentKey: _enrichmentKey,
          observationId,
          traceId,
          startTime,
          endTime,
          ...rest
        }) => rest,
      ),
    currentTurn: {
      messages: current.map(
        ({
          identityKey: _identityKey,
          enrichmentKey: _enrichmentKey,
          ...message
        }) => message,
      ),
      nestingLevel: firstGeneration?.nestingLevel ?? 0,
      observations: currentContributors.map(({ id, traceId }) => ({
        id,
        traceId,
      })),
    },
  };
}
