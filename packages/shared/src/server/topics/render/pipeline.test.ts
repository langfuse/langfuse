import { describe, expect, it } from "vitest";
import { transcriptFixtures } from "../../transcript/__tests__/fixtures";
import { topicsPipelineFixtures } from "./__tests__/pipeline-fixtures";
import { createObservation } from "../../test-utils/tracing-factory";
import { convertObservation } from "../../repositories/observations_converters";
import { orderObservations } from "../../transcript/ordering";
import { assembleTranscriptInputs } from "../../transcript/context";
import { serializeTraceTranscriptInputs } from "../../eventsDispatch/storage";
import { traceTranscriptV1Schema } from "../../eventsDispatch/versions/v1";
import {
  fromStoredExecutionIssuesV1,
  fromStoredTranscriptV1,
} from "../../eventsDispatch/serialization";
import {
  prepareAssembledTopicTranscript,
  renderStoredTopicText,
} from "./model-input";

type Seed = Parameters<typeof createObservation>[0];

/** Observations → dispatch envelope (JSON round trip) → Topics projection and text, as in production minus S3. */
function runPipeline(seeds: Seed[]) {
  const inputs = assembleTranscriptInputs(
    orderObservations(
      seeds.map((seed) => convertObservation(createObservation(seed))),
    ),
  );
  const { json } = serializeTraceTranscriptInputs({
    ...inputs,
    traceContext: {
      sessionId: null,
      traceTimestamp: "2026-01-01T12:00:00.000Z",
      environment: "default",
      traceName: null,
    },
  });
  const stored = traceTranscriptV1Schema.parse(JSON.parse(json));
  const transcript =
    stored.transcript && fromStoredTranscriptV1(stored.transcript);
  const executionIssues = fromStoredExecutionIssuesV1(stored.executionIssues);
  const rootIO = stored.rootIO ?? null;
  const projection = prepareAssembledTopicTranscript(transcript, rootIO);
  const rendered = projection.hasContent
    ? renderStoredTopicText(transcript, executionIssues, rootIO)
    : null;
  return { transcript, rootIO, projection, rendered };
}

// Tool-definition carriers must never become empty user messages (#22275).
const PHANTOM_MESSAGE = '"value":{}';

describe.each(topicsPipelineFixtures)("Topics pipeline: $name", (fixture) => {
  it("shows the summary model the run's request and answer", () => {
    const { transcript, rootIO, projection, rendered } = runPipeline(
      fixture.observations,
    );
    expect(transcript !== null).toBe(fixture.topics.transcript);
    // Root I/O is stored only in place of a missing transcript.
    if (transcript) expect(rootIO).toBeNull();
    expect(projection.hasContent).toBe(fixture.topics.hasContent);
    expect(projection.text).not.toContain(PHANTOM_MESSAGE);
    if (!fixture.topics.hasContent) return;
    if (fixture.topics.response)
      expect(rendered?.response).toBe(fixture.topics.response);
    for (const text of fixture.topics.contains ?? [])
      expect(rendered?.text).toContain(text);
    for (const text of fixture.topics.excludes ?? [])
      expect(rendered?.text).not.toContain(text);
    for (const text of fixture.topics.header ?? [])
      expect(rendered?.text).toContain(text);
  });
});

// Every reviewed transcript shape must also reach the summary model intact.
describe.each(transcriptFixtures)(
  "Topics pipeline (transcript fixture): $name",
  (fixture) => {
    it("keeps the transcript, renders it, and adds no root I/O", () => {
      const { transcript, rootIO, projection, rendered } = runPipeline(
        fixture.observations,
      );
      expect(transcript !== null).toBe(fixture.expected !== null);
      expect(projection.text).not.toContain(PHANTOM_MESSAGE);
      if (!fixture.expected) return;
      expect(rootIO).toBeNull();
      expect(projection.hasContent).toBe(true);
      expect(rendered?.response).not.toBe("unreadable");
      // The current turn's user text reaches the model.
      const userTexts = fixture.expected.threads.flatMap((thread) =>
        thread.currentTurn.messages
          .filter((message) => message.role === "user")
          .flatMap((message) => message.parts)
          .flatMap((part) => (part.type === "text" ? [part.text] : [])),
      );
      for (const text of userTexts) expect(rendered?.text).toContain(text);
    });
  },
);
