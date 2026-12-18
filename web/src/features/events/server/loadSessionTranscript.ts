import {
  assembleTranscriptContext,
  getObservationsWithIOForSessionFromEvents,
  orderObservations,
  serializeTraceTranscriptInputs,
} from "@langfuse/shared/src/server";
import {
  withStatusOnlyToolResult,
  withToolObservationStatus,
} from "./loadTraceTranscript";

type SessionTranscriptUnavailableReason =
  | "too_large"
  | "too_many_observations"
  | "no_messages";

const unavailable = (
  unavailableReason: SessionTranscriptUnavailableReason,
) => ({
  transcript: null,
  executionIssues: [],
  unavailableReason,
});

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
  const assembled = assembleTranscriptContext(
    orderObservations(read.observations.map(withStatusOnlyToolResult)),
  );
  if (
    !assembled?.transcript.threads.some(
      (thread) =>
        thread.conversationHistory.length > 0 ||
        thread.currentTurn.messages.length > 0,
    )
  )
    return unavailable("no_messages");
  const { tooLarge } = serializeTraceTranscriptInputs({
    transcript: assembled.transcript,
    executionIssues: assembled.executionIssues,
    traceContext: {
      sessionId: session.sessionId,
      traceTimestamp: session.timestamp.toISOString(),
      environment: read.observations[0]?.environment ?? "default",
      traceName: null,
    },
  });
  if (tooLarge) return unavailable("too_large");
  return {
    transcript: withToolObservationStatus(
      assembled.transcript,
      read.observations,
    ),
    executionIssues: assembled.executionIssues,
    unavailableReason: null,
  };
}
