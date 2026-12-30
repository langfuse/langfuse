import type { Observation } from "../../domain/observations";
import { serializeTranscriptInputs } from "../eventsDispatch/storage";
import { normalizeIO } from "../normalized-io/parser";
import type { FullEventsObservation } from "../queries/createGenerationsQuery";
import { getObservationsWithIOForSessionFromEvents } from "../repositories/events";
import { orderObservations } from "../transcript/ordering";
import { assembleTranscript } from "../transcript/transcript";
import type { Transcript, TranscriptObservation } from "../transcript/types";

/** A transcript whose current-turn messages carry their TOOL observation's status. */
export type TranscriptWithToolStatus = Omit<Transcript, "threads"> & {
  threads: Array<
    Omit<Transcript["threads"][number], "currentTurn"> & {
      currentTurn: Omit<
        Transcript["threads"][number]["currentTurn"],
        "messages"
      > & {
        messages: Array<
          Transcript["threads"][number]["currentTurn"]["messages"][number] & {
            level?: FullEventsObservation["level"];
            statusMessage?: FullEventsObservation["statusMessage"];
          }
        >;
      };
    }
  >;
};

export type SessionTranscriptUnavailableReason =
  | "too_large"
  | "too_many_observations"
  | "no_messages";

const unavailable = (
  unavailableReason: SessionTranscriptUnavailableReason,
  jsonLength?: number,
) => ({ transcript: null, unavailableReason, jsonLength });

/**
 * Assemble one transcript from every observation of a session, the way a
 * session evaluation reads it. A session without messages, or whose stored
 * envelope would exceed the transcript character limit, returns an
 * unavailable reason instead of a partial transcript. The returned transcript
 * and trace context are the envelope that was measured; `jsonLength` is its
 * length, also when it exceeds the limit.
 */
export function assembleSessionTranscript(
  session: { sessionId: string; timestamp: Date },
  rows: Array<TranscriptObservation & Pick<Observation, "environment">>,
) {
  // The rows may repeat an observation in several versions; everything below
  // uses the one version these rows keep.
  const observations = orderObservations(rows);
  const transcript = assembleTranscript(observations);
  if (
    !transcript?.threads.some(
      (thread) =>
        thread.conversationHistory.length > 0 ||
        thread.currentTurn.messages.length > 0,
    )
  )
    return unavailable("no_messages");
  const traceContext = {
    sessionId: session.sessionId,
    traceTimestamp: session.timestamp.toISOString(),
    environment: observations[0]?.environment ?? "default",
    traceName: null,
  };
  const { jsonLength, tooLarge } = serializeTranscriptInputs({
    transcript,
    executionIssues: [],
    traceContext,
  });
  if (tooLarge) return unavailable("too_large", jsonLength);
  return { transcript, traceContext, unavailableReason: null, jsonLength };
}

/**
 * Read a session's observations and assemble them with
 * `assembleSessionTranscript`. Sessions the repository refuses to read return
 * its unavailable reason.
 */
export async function loadSessionTranscript(session: {
  projectId: string;
  sessionId: string;
  /** Session anchor; observations from one day before it onwards are read. */
  timestamp: Date;
}) {
  const read = await getObservationsWithIOForSessionFromEvents(session);
  if ("unavailableReason" in read) return unavailable(read.unavailableReason);
  return assembleSessionTranscript(session, read.observations);
}

/**
 * Status-only executions still need a response row. Use normal assembly
 * matching without recovering IDs from metadata or inventing calls.
 */
export function withStatusOnlyToolResult(
  observation: FullEventsObservation,
): FullEventsObservation {
  if (
    observation.type !== "TOOL" ||
    !(
      observation.level === "ERROR" ||
      observation.level === "WARNING" ||
      observation.statusMessage
    ) ||
    normalizeIO({
      kind: "io",
      io: {
        input: undefined,
        output: observation.output,
        metadata: observation.metadata,
      },
    }).messages.some((message) => message.parts.length > 0)
  )
    return observation;
  return {
    ...observation,
    output: {
      type: "tool-result",
      toolCallId: null,
      toolName: observation.name,
      output: null,
      isError: observation.level === "ERROR",
    },
  };
}

/** Copy each TOOL observation's level and status message onto its messages. */
export function withToolObservationStatus(
  transcript: Transcript | null,
  observations: readonly FullEventsObservation[],
): TranscriptWithToolStatus | null {
  if (!transcript) return null;
  const tools = new Map(
    observations
      .filter(
        (observation) =>
          observation.type === "TOOL" &&
          (observation.level !== undefined ||
            observation.statusMessage !== undefined),
      )
      .map((observation) => [
        `${observation.traceId}:${observation.id}`,
        observation,
      ]),
  );
  if (tools.size === 0) return transcript;
  return {
    ...transcript,
    threads: transcript.threads.map((thread) => ({
      ...thread,
      currentTurn: {
        ...thread.currentTurn,
        messages: thread.currentTurn.messages.map((message) => {
          // Observation IDs repeat across the traces of a session.
          const observation = tools.get(
            `${message.traceId}:${message.observationId}`,
          );
          if (!observation) return message;
          return {
            ...message,
            level: observation.level,
            statusMessage: observation.statusMessage,
          };
        }),
      },
    })),
  };
}
