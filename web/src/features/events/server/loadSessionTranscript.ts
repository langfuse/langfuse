import {
  assembleTranscript,
  getObservationsWithIOForSessionFromEvents,
  orderObservations,
  serializeTraceTranscriptInputs,
} from "@langfuse/shared/src/server";
import {
  withStatusOnlyToolResult,
  withToolObservationStatus,
} from "./loadTraceTranscript";

export type SessionTranscriptUnavailableReason =
  | "too_large"
  | "too_many_observations"
  | "no_messages";

const unavailable = (
  unavailableReason: SessionTranscriptUnavailableReason,
) => ({ transcript: null, unavailableReason });

/**
 * Assemble one transcript from every observation of a session, the way a
 * session evaluation reads it. Sessions the repository refuses to read, or
 * whose stored envelope would exceed the transcript character limit, return
 * an unavailable reason instead of a partial transcript.
 */
export async function loadSessionTranscript(session: {
  projectId: string;
  sessionId: string;
  /** Session anchor; observations from one day before it onwards are read. */
  timestamp: Date;
}) {
  const read = await getObservationsWithIOForSessionFromEvents(session);
  if ("unavailableReason" in read) return unavailable(read.unavailableReason);
  // The read may repeat an observation in several versions; everything below
  // uses the one version these rows keep.
  const observations = orderObservations(
    read.observations.map(withStatusOnlyToolResult),
  );
  const transcript = assembleTranscript(observations);
  if (
    !transcript?.threads.some(
      (thread) =>
        thread.conversationHistory.length > 0 ||
        thread.currentTurn.messages.length > 0,
    )
  )
    return unavailable("no_messages");
  const { tooLarge } = serializeTraceTranscriptInputs({
    transcript,
    executionIssues: [],
    traceContext: {
      sessionId: session.sessionId,
      traceTimestamp: session.timestamp.toISOString(),
      environment: observations[0]?.environment ?? "default",
      traceName: null,
    },
  });
  if (tooLarge) return unavailable("too_large");
  return {
    transcript: withToolObservationStatus(transcript, observations),
    unavailableReason: null,
  };
}
