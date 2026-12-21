import type { TranscriptFixture } from "../fixture-types";

const traceId = "compacted-media-trace";
const projectId = "transcript-fixture-project";
const systemPrompt = "Inspect the canvas and report its state.";
const screenshotUrl = "https://example.com/canvas.png";

const system = { role: "system", content: systemPrompt };
const screenshot = {
  role: "user",
  content: [{ type: "image_url", image_url: { url: screenshotUrl } }],
};
const placeholder = { role: "user", content: "<image>" };
const reply1 = { role: "assistant", content: "Waiting for update 1." };
const reply2 = { role: "assistant", content: "Waiting for update 2." };
const reply3 = { role: "assistant", content: "Canvas unchanged." };

const time = (second: number) =>
  `2030-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;

const provenance = (id: string, start: number, end: number) => ({
  observationId: id,
  traceId,
  startTime: new Date(time(start)),
  endTime: new Date(time(end)),
});

const screenshotPart = {
  type: "file" as const,
  mediaType: "image/*",
  content: { kind: "url" as const, url: screenshotUrl },
};

export const slidingWindowCompactedMediaFixture: TranscriptFixture = {
  name: "Sliding-window media compaction retains repeated tail screenshot",
  description:
    "Three generations send the same screenshot while replacing older images with a text placeholder. The compacted placeholder in history is suppressed and the new identical screenshot at the tail is emitted.",
  observations: [
    {
      project_id: projectId,
      trace_id: traceId,
      id: "step-1",
      parent_observation_id: null,
      type: "GENERATION",
      name: "Inspect canvas",
      start_time: time(1),
      end_time: time(2),
      input: JSON.stringify([system, screenshot]),
      output: JSON.stringify(reply1),
    },
    {
      project_id: projectId,
      trace_id: traceId,
      id: "step-2",
      parent_observation_id: null,
      type: "GENERATION",
      name: "Inspect canvas",
      start_time: time(3),
      end_time: time(4),
      input: JSON.stringify([system, screenshot, reply1, screenshot]),
      output: JSON.stringify(reply2),
    },
    {
      project_id: projectId,
      trace_id: traceId,
      id: "step-3",
      parent_observation_id: null,
      type: "GENERATION",
      name: "Inspect canvas",
      start_time: time(5),
      end_time: time(6),
      input: JSON.stringify([
        system,
        placeholder,
        reply1,
        screenshot,
        reply2,
        screenshot,
      ]),
      output: JSON.stringify(reply3),
    },
  ],
  expected: {
    threads: [
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [
            { id: "step-1", traceId },
            { id: "step-2", traceId },
            { id: "step-3", traceId },
          ],
          messages: [
            {
              role: "system",
              source: "input",
              parts: [{ type: "text", text: systemPrompt }],
              ...provenance("step-1", 1, 2),
            },
            {
              role: "user",
              source: "input",
              parts: [screenshotPart],
              ...provenance("step-1", 1, 2),
            },
            {
              role: "assistant",
              source: "output",
              parts: [{ type: "text", text: reply1.content }],
              ...provenance("step-1", 1, 2),
            },
            {
              role: "user",
              source: "input",
              parts: [screenshotPart],
              ...provenance("step-2", 3, 4),
            },
            {
              role: "assistant",
              source: "output",
              parts: [{ type: "text", text: reply2.content }],
              ...provenance("step-2", 3, 4),
            },
            {
              role: "user",
              source: "input",
              parts: [screenshotPart],
              ...provenance("step-3", 5, 6),
            },
            {
              role: "assistant",
              source: "output",
              parts: [{ type: "text", text: reply3.content }],
              ...provenance("step-3", 5, 6),
            },
          ],
        },
      },
    ],
  },
};
