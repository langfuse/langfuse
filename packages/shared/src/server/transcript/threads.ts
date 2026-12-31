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
import { createMessageDeduplicator, hasMedia } from "./replay";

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

/**
 * Fallback thread lookup when historical media messages were replaced by
 * placeholders (for example, sliding-window screenshot pruning). Matches a
 * thread whose non-media continuity messages all appear in the input and whose
 * missing media messages are followed by at least one non-media anchor.
 */
function findThreadWithReplacedMedia(
  threads: ThreadState[],
  keysFor: (thread: ThreadState) => Set<string | undefined>,
) {
  return threads.findLast((thread) => {
    const defining = thread.messages.filter(contributesToContinuity);
    const incomingKeys = keysFor(thread);
    const lastMissingMedia = defining.findLastIndex(
      (message) => hasMedia(message) && !incomingKeys.has(message.identityKey),
    );
    if (lastMissingMedia === -1) return false;
    return (
      defining
        .slice(lastMissingMedia + 1)
        .some((message) => !hasMedia(message)) &&
      defining
        .filter((message) => !hasMedia(message))
        .every((message) => incomingKeys.has(message.identityKey))
    );
  });
}

/**
 * Find the newest thread whose continuity-defining messages all appear in the
 * input, falling back to replaced-media matching when no exact match exists.
 */
export function findThread(
  threads: ThreadState[],
  input: PreparedMessage[],
  toolCalls: ToolCallRegistry,
) {
  if (threads.length === 0) return undefined;

  const rawKeys = new Set(
    input.filter(contributesToContinuity).map((message) => message.identityKey),
  );
  // Claimed tool results are stripped when appending to a thread, so include
  // both raw and stripped identity keys for each candidate thread.
  const keysFor = (thread: ThreadState) => {
    const claimed = toolCalls.claimInputResults(thread, input);
    if (claimed.size === 0) return rawKeys;

    const keys = new Set(rawKeys);
    for (const message of input) {
      const parts = message.parts.filter((part) => !claimed.has(part));
      if (parts.length === 0 || parts.length === message.parts.length) continue;

      const stripped = prepareMessage({ ...message, parts });
      if (contributesToContinuity(stripped)) keys.add(stripped.identityKey);
    }
    return keys;
  };
  const exact = threads.findLast((thread) => {
    const defining = thread.messages.filter(contributesToContinuity);
    if (defining.length === 0) return false;

    const incomingKeys = keysFor(thread);
    return defining.every((message) => incomingKeys.has(message.identityKey));
  });
  return exact ?? findThreadWithReplacedMedia(threads, keysFor);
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

/** Split a thread into replayed history and its current turn. */
export function splitTurn({
  messages,
  contributors,
  replayEnrichments,
}: ThreadState): Thread {
  // Input replayed before the first output is history up to the previous
  // turn's last assistant or tool message.
  const firstOutput = messages.findIndex(({ source }) => source === "output");
  const replayed = messages.slice(
    0,
    firstOutput === -1 ? undefined : firstOutput,
  );
  let turnStart =
    replayed.findLastIndex(
      (message) =>
        (message.role === "assistant" || message.role === "tool") &&
        !replayEnrichments.has(message),
    ) + 1;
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
